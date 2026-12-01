import { logger, emitEvent, runInTransaction } from '@marketplace/shared';
import { Payment } from '../models/Payment.js';
import { LedgerEntry, Adjustment } from '../models/Ledger.js';
import { Refund } from '../models/Refund.js';
import { getProvider } from '../providers/index.js';
import { getVendor } from '../lib/vendorClient.js';
import { commissionFor, commissionReversal } from '../lib/money.js';

const PAYOUT_HOLD_DAYS = () => Number(process.env.PAYOUT_HOLD_DAYS ?? 7);

/* ---------------------------------------------------------------------------
 * order.created  →  capture payment, create escrow ledger, emit payment.*
 * Idempotent: Payment.orderId is unique and the provider call carries orderId
 * as its idempotency key, so a replayed event can never double-charge.
 * ------------------------------------------------------------------------- */
export async function handleOrderCreated(p, envelope) {
  const correlationId = envelope?.correlationId || null;
  const existing = await Payment.findOne({ orderId: p.orderId });
  if (existing) {
    await emitOutcome(existing, p, correlationId);
    return;
  }

  // Snapshot each vendor's commission at time of sale. A vendor-service outage
  // throws here → the broker redelivers; nothing has been charged yet.
  const commissionBySub = [];
  for (const sub of p.subOrders) {
    const vendor = await getVendor(sub.vendorId, correlationId);
    commissionBySub.push({
      sub,
      pct: vendor.commissionPct ?? Number(process.env.DEFAULT_COMMISSION_PCT || 10)
    });
  }

  const provider = getProvider();
  const charge = await provider.charge({
    amount: p.totalAmount,
    currency: p.currency,
    orderId: p.orderId,
    paymentMethod: p.paymentMethod,
    idempotencyKey: p.orderId
  });

  if (!charge.ok) {
    let failed;
    try {
      failed = await Payment.create({
        orderId: p.orderId,
        customerId: p.customerId,
        amount: p.totalAmount,
        currency: p.currency,
        status: 'failed',
        escrow: 'n/a',
        provider: provider.name,
        providerRef: charge.providerRef,
        failureReason: charge.failureReason
      });
    } catch (err) {
      if (err.code !== 11000) throw err;
      failed = await Payment.findOne({ orderId: p.orderId });
    }
    await emitOutcome(failed, p, correlationId);
    return;
  }

  let payment;
  try {
    payment = await runInTransaction(async (session) => {
      const opts = session ? { session } : undefined;
      const [created] = await Payment.create(
        [
          {
            orderId: p.orderId,
            customerId: p.customerId,
            amount: p.totalAmount,
            currency: p.currency,
            status: 'captured',
            provider: provider.name,
            providerRef: charge.providerRef,
            capturedAt: new Date()
          }
        ],
        opts
      );
      await LedgerEntry.create(
        commissionBySub.map(({ sub, pct }) => ({
          orderId: p.orderId,
          subOrderId: sub.subOrderId,
          vendorId: sub.vendorId,
          paymentId: created._id,
          gross: sub.subtotal,
          commissionPct: pct,
          commission: commissionFor(sub.subtotal, pct)
        })),
        // One ledger row per vendor sub-order. Mongoose REQUIRES ordered:true to insert several
        // documents inside a transaction; without it a multi-vendor order throws here.
        session ? { session, ordered: true } : undefined
      );
      await emitEvent('payment.succeeded', succeededPayload(created, p), {
        session,
        dedupeKey: `payment.succeeded:${p.orderId}`,
        correlationId
      });
      return created;
    });
  } catch (err) {
    if (err.code === 11000) {
      payment = await Payment.findOne({ orderId: p.orderId });
      if (payment) await emitOutcome(payment, p, correlationId);
      return;
    }
    throw err;
  }
  logger.info({ orderId: p.orderId, amount: p.totalAmount }, '[Payments] payment captured, funds held in escrow');
}

function succeededPayload(payment, p) {
  return {
    orderId: p.orderId,
    customerId: p.customerId,
    paymentId: payment._id.toString(),
    amount: payment.amount,
    lines: p.subOrders.flatMap((s) =>
      s.items.map((i) => ({ subOrderId: s.subOrderId, vendorId: s.vendorId, productId: i.productId, qty: i.qty }))
    )
  };
}

async function emitOutcome(payment, p, correlationId) {
  if (payment.status === 'failed') {
    await emitEvent(
      'payment.failed',
      { orderId: p.orderId, customerId: p.customerId, reason: payment.failureReason || 'PAYMENT_FAILED' },
      { dedupeKey: `payment.failed:${p.orderId}`, correlationId }
    );
  } else {
    await emitEvent('payment.succeeded', succeededPayload(payment, p), {
      dedupeKey: `payment.succeeded:${p.orderId}`,
      correlationId
    });
  }
}

/* ---------------------------------------------------------------------------
 * Refund (the saga's compensating action for money)
 * ------------------------------------------------------------------------- */
export async function processRefund({ refundKey, orderId, subOrderId, returnId = null, amount, reason, correlationId }) {
  const payment = await Payment.findOne({ orderId });
  if (!payment) throw new Error(`Payment for order ${orderId} not found yet`); // retry later
  if (payment.status === 'failed') return null; // nothing was ever charged

  let refund = await Refund.findOne({ refundKey });
  if (!refund) {
    try {
      refund = await Refund.create({
        refundKey,
        orderId,
        subOrderId,
        returnId,
        paymentId: payment._id,
        amount,
        reason
      });
    } catch (err) {
      if (err.code !== 11000) throw err;
      refund = await Refund.findOne({ refundKey });
    }
  }

  if (refund.status !== 'completed') {
    // Provider call is idempotent on refundKey: safe to repeat after a crash.
    const result = await getProvider().refund({
      providerRef: payment.providerRef,
      amount: refund.amount,
      idempotencyKey: refundKey
    });

    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};
      const claimed = await Refund.findOneAndUpdate(
        { _id: refund._id, ledgerApplied: false },
        { $set: { ledgerApplied: true, providerRef: result.refundRef } },
        { new: true, ...opts }
      );
      if (!claimed) return; // someone else already applied it

      const applied = await applyRefundToLedger(claimed, session);
      await Refund.updateOne(
        { _id: refund._id },
        { $set: { status: 'completed', commissionReversed: applied.commissionReversed, settlement: applied.settlement, vendorId: applied.vendorId } },
        opts
      );
      await Payment.updateOne(
        { _id: payment._id },
        [
          {
            $set: {
              refundedAmount: { $add: ['$refundedAmount', refund.amount] },
              status: {
                $cond: [
                  { $gte: [{ $add: ['$refundedAmount', refund.amount] }, '$amount'] },
                  'refunded',
                  'partially_refunded'
                ]
              }
            }
          }
        ],
        opts
      );
    });
    refund = await Refund.findById(refund._id);
  }

  if (refund.status === 'completed') {
    const body = {
      refundId: refund._id.toString(),
      orderId: String(orderId),
      subOrderId: subOrderId ? String(subOrderId) : null,
      returnId,
      amount: refund.amount,
      reason,
      vendorId: refund.vendorId ? refund.vendorId.toString() : null,
      customerId: payment.customerId.toString()
    };
    await emitEvent('payment.refunded', body, { dedupeKey: `payment.refunded:${refundKey}`, correlationId });
    if (returnId) {
      await emitEvent('refund.completed', body, { dedupeKey: `refund.completed:${refundKey}`, correlationId });
    }
  }
  return refund;
}

/**
 * Book the refund against the vendor's settlement position.
 *  - Money not yet claimed by a payout  → reduce the ledger entry (commission handed back pro-rata).
 *  - Money already paid / being paid    → record an Adjustment debt recovered from FUTURE payouts.
 */
async function applyRefundToLedger(refund, session) {
  const opts = session ? { session } : {};
  const entry = await LedgerEntry.findOne({ orderId: refund.orderId, subOrderId: refund.subOrderId }, null, opts);
  if (!entry) throw new Error(`Ledger entry missing for sub-order ${refund.subOrderId}`);

  const remaining = entry.gross - entry.refundedGross;
  const amount = Math.min(refund.amount, remaining);
  if (amount !== refund.amount) {
    logger.warn({ refundId: refund._id, requested: refund.amount, remaining }, '[Payments] refund clamped to refundable remainder');
  }
  const reversed = commissionReversal(entry, amount);

  const fullyRefunded = entry.refundedGross + amount === entry.gross;
  const updated = await LedgerEntry.findOneAndUpdate(
    { _id: entry._id, status: { $in: ['held', 'releasable'] } },
    {
      $inc: { refundedGross: amount, commissionReversed: reversed },
      ...(fullyRefunded ? { $set: { status: 'refunded' } } : {})
    },
    { new: true, ...opts }
  );
  if (updated) {
    return { settlement: 'ledger', commissionReversed: reversed, vendorId: entry.vendorId };
  }

  // Already in / past a payout: the vendor owes the platform their share of this refund.
  const debt = amount - reversed;
  if (debt > 0) {
    await Adjustment.create(
      [
        {
          vendorId: entry.vendorId,
          refundId: refund._id,
          orderId: refund.orderId,
          amount: debt,
          remaining: debt,
          reason: refund.reason
        }
      ],
      opts
    );
  }
  return { settlement: 'adjustment', commissionReversed: reversed, vendorId: entry.vendorId };
}

/** stock.failed → refund every sub-order of the order in full. */
export async function handleStockFailed(p, envelope) {
  const entries = await LedgerEntry.find({ orderId: p.orderId });
  if (entries.length === 0) {
    const payment = await Payment.findOne({ orderId: p.orderId });
    if (!payment) throw new Error(`stock.failed for ${p.orderId} but no payment recorded yet`);
    return;
  }
  for (const e of entries) {
    const remaining = e.gross - e.refundedGross;
    if (remaining <= 0) continue;
    await processRefund({
      refundKey: `order:${p.orderId}:${e.subOrderId}:stock_failed`,
      orderId: p.orderId,
      subOrderId: e.subOrderId,
      amount: remaining,
      reason: 'STOCK_UNAVAILABLE',
      correlationId: envelope?.correlationId
    });
  }
}

/** suborder.cancelled → refund that sub-order's remaining gross. */
export async function handleSubOrderCancelled(p, envelope) {
  const entry = await LedgerEntry.findOne({ orderId: p.orderId, subOrderId: p.subOrderId });
  if (!entry) throw new Error(`No ledger entry for sub-order ${p.subOrderId} yet`);
  const remaining = entry.gross - entry.refundedGross;
  if (remaining <= 0) return;
  await processRefund({
    refundKey: `suborder:${p.subOrderId}:cancelled`,
    orderId: p.orderId,
    subOrderId: p.subOrderId,
    amount: remaining,
    reason: p.reason || 'SUBORDER_CANCELLED',
    correlationId: envelope?.correlationId
  });
}

/** refund.requested (approved return / dispute resolution) → partial refund of a sub-order. */
export async function handleRefundRequested(p, envelope) {
  await processRefund({
    refundKey: `return:${p.returnId}`,
    orderId: p.orderId,
    subOrderId: p.subOrderId,
    returnId: p.returnId,
    amount: p.amount,
    reason: p.reason || 'RETURN',
    correlationId: envelope?.correlationId
  });
}

/** suborder.delivered → escrow release clock starts (held → releasable after the hold window). */
export async function handleSubOrderDelivered(p) {
  const deliveredAt = p.deliveredAt ? new Date(p.deliveredAt) : new Date();
  const holdUntil = new Date(deliveredAt.getTime() + PAYOUT_HOLD_DAYS() * 86_400_000);
  const res = await LedgerEntry.updateOne(
    { orderId: p.orderId, subOrderId: p.subOrderId, status: 'held' },
    { $set: { status: 'releasable', deliveredAt, holdUntil } }
  );
  if (res.matchedCount === 0) {
    const exists = await LedgerEntry.exists({ orderId: p.orderId, subOrderId: p.subOrderId });
    if (!exists) throw new Error(`Ledger entry for ${p.subOrderId} not found yet`);
  }
}

export async function getPaymentForOrder(orderId, user) {
  const payment = await Payment.findOne({ orderId });
  if (!payment) return null;
  if (user.role !== 'admin' && payment.customerId.toString() !== user.id) return null;
  const refunds = await Refund.find({ orderId }).sort({ createdAt: 1 });
  return { payment: payment.toJSON(), refunds: refunds.map((r) => r.toJSON()) };
}
