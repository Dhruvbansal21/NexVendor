import { Product } from '../models/Product.js';
import { Reservation } from '../models/Reservation.js';
import { conflict, emitEvent, runInTransaction, logger } from '@marketplace/shared';

/**
 * Synchronous, NON-reserving check used at order creation. It gives the customer an instant
 * 409 for obvious shortages and returns trusted server-side prices. The authoritative,
 * race-safe reservation happens later, after payment, in reserveForOrder().
 */
export async function checkStock(items) {
  // Aggregate requested quantities per product so duplicate cart lines cannot bypass stock checks.
  const requiredByProduct = new Map();
  for (const item of items) {
    requiredByProduct.set(item.productId, (requiredByProduct.get(item.productId) || 0) + item.qty);
  }

  const productsById = new Map();
  for (const [productId, totalQty] of requiredByProduct) {
    const p = await Product.findOne({
      _id: productId,
      status: 'active',
      vendorStatus: 'verified',
      stock: { $gte: totalQty }
    });
    if (!p) {
      throw conflict(
        `Insufficient stock or product inactive for productId: ${productId}`,
        'STOCK_UNAVAILABLE',
        [{ productId, requestedQty: totalQty }]
      );
    }
    productsById.set(productId, p);
  }

  return items.map((item) => {
    const p = productsById.get(item.productId);
    return {
      productId: p._id.toString(),
      title: p.title,
      unitPrice: p.price,
      vendorId: p.vendorId.toString(),
      storeName: p.storeName,
      qty: item.qty,
      lineTotal: p.price * item.qty
    };
  });
}

class StockShortage extends Error {
  constructor(productId) {
    super(`Insufficient stock for ${productId}`);
    this.productId = productId;
  }
}

/**
 * payment.succeeded → reserve stock for the whole order, all-or-nothing.
 * Idempotent: Reservation.orderId is unique, and the decrements + reservation row + outbox event
 * commit in ONE transaction (Atlas / replica set). Replays re-emit the stored outcome.
 */
export async function reserveForOrder(p, envelope) {
  const correlationId = envelope?.correlationId || null;
  const existing = await Reservation.findOne({ orderId: p.orderId });
  if (existing) {
    await emitOutcome(existing, p, correlationId);
    return;
  }

  // Merge duplicate products across sub-orders for the stock decrement, keep lines for release.
  const wanted = new Map();
  for (const l of p.lines) wanted.set(l.productId, (wanted.get(l.productId) || 0) + l.qty);

  try {
    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};
      const done = [];
      try {
        for (const [productId, qty] of wanted) {
          const updated = await Product.findOneAndUpdate(
            { _id: productId, status: 'active', vendorStatus: 'verified', stock: { $gte: qty } },
            { $inc: { stock: -qty } },
            { new: true, ...opts }
          );
          if (!updated) throw new StockShortage(productId);
          done.push({ productId, qty });
        }
      } catch (err) {
        // Without a transaction we must undo by hand; with one, aborting rolls everything back.
        if (!session) {
          for (const d of done) await Product.updateOne({ _id: d.productId }, { $inc: { stock: d.qty } });
        }
        throw err;
      }
      await Reservation.create(
        [
          {
            orderId: p.orderId,
            status: 'reserved',
            lines: p.lines.map((l) => ({ subOrderId: l.subOrderId, productId: l.productId, qty: l.qty }))
          }
        ],
        opts
      );
      await emitEvent(
        'stock.reserved',
        { orderId: p.orderId, customerId: p.customerId },
        { session, dedupeKey: `stock.reserved:${p.orderId}`, correlationId }
      );
    });
    logger.info({ orderId: p.orderId }, '[Catalogue] stock reserved after payment');
  } catch (err) {
    if (err.code === 11000) {
      const prior = await Reservation.findOne({ orderId: p.orderId });
      if (prior) await emitOutcome(prior, p, correlationId);
      return;
    }
    if (!(err instanceof StockShortage)) throw err; // infra error → retry via broker

    // Business failure: record it and trigger the compensating refund.
    try {
      await Reservation.create({
        orderId: p.orderId,
        status: 'failed',
        failureReason: `STOCK_UNAVAILABLE:${err.productId}`
      });
    } catch (e) {
      if (e.code !== 11000) throw e;
    }
    await emitEvent(
      'stock.failed',
      { orderId: p.orderId, customerId: p.customerId, reason: 'STOCK_UNAVAILABLE', productId: err.productId },
      { dedupeKey: `stock.failed:${p.orderId}`, correlationId }
    );
    logger.warn({ orderId: p.orderId, productId: err.productId }, '[Catalogue] stock reservation failed → refund will be triggered');
  }
}

async function emitOutcome(reservation, p, correlationId) {
  if (reservation.status === 'reserved') {
    await emitEvent('stock.reserved', { orderId: p.orderId, customerId: p.customerId }, { dedupeKey: `stock.reserved:${p.orderId}`, correlationId });
  } else {
    await emitEvent(
      'stock.failed',
      { orderId: p.orderId, customerId: p.customerId, reason: 'STOCK_UNAVAILABLE' },
      { dedupeKey: `stock.failed:${p.orderId}`, correlationId }
    );
  }
}

/**
 * suborder.cancelled → put that sub-order's stock back. The findOneAndUpdate flips `released`
 * atomically and returns the PRE-image, so exactly one delivery can ever credit the stock.
 */
export async function releaseForSubOrder(p) {
  const before = await Reservation.findOneAndUpdate(
    { orderId: p.orderId, status: 'reserved', lines: { $elemMatch: { subOrderId: p.subOrderId, released: false } } },
    { $set: { 'lines.$[l].released': true } },
    { arrayFilters: [{ 'l.subOrderId': p.subOrderId, 'l.released': false }], new: false }
  );
  if (!before) return; // nothing to release (already released, or never reserved)

  for (const l of before.lines) {
    if (l.subOrderId === p.subOrderId && !l.released) {
      await Product.updateOne({ _id: l.productId }, { $inc: { stock: l.qty } });
    }
  }
  logger.info({ orderId: p.orderId, subOrderId: p.subOrderId }, '[Catalogue] stock released for cancelled sub-order');
}
