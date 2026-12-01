import { Order } from '../models/Order.js';
import {
  notFound,
  forbidden,
  conflict,
  internalRequest,
  logger,
  AppError,
  emitEvent,
  runInTransaction,
  parsePagination
} from '@marketplace/shared';

const CATALOGUE_URL = () => process.env.CATALOGUE_URL || 'http://127.0.0.1:4003';
const VENDOR_URL = () => process.env.VENDOR_URL || 'http://127.0.0.1:4002';

const VALID_TRANSITIONS = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['packed', 'cancelled'],
  packed: ['shipped'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: []
};

async function getVendorByUserId(userId, correlationId) {
  try {
    const res = await internalRequest(`${VENDOR_URL()}/internal/vendors/by-user/${userId}`, { correlationId });
    return res.data;
  } catch (err) {
    if (err.statusCode === 404) return null;
    throw err;
  }
}

/* ---------------------------------------------------------------------------
 * POST /api/orders  — saga step 1
 *
 *   1. Idempotency-Key replay check (unique {customerId, idempotencyKey}).
 *   2. Synchronous, NON-reserving stock check → instant 409 + trusted prices.
 *   3. In ONE transaction: insert Order(pending_payment) + OutboxEvent(order.created).
 *      The HTTP response returns now; payment, stock and confirmation happen
 *      asynchronously via events (payments → catalogue → orders).
 * ------------------------------------------------------------------------- */
export async function createOrder({ customerId, idempotencyKey, items, shippingAddress, paymentMethod, correlationId }) {
  const existing = await Order.findOne({ customerId, idempotencyKey });
  if (existing) {
    logger.info({ customerId, idempotencyKey }, '[Order-Service] Idempotent order replay detected');
    return { order: existing.toJSON(), isReplay: true };
  }

  const checked = await internalRequest(`${CATALOGUE_URL()}/internal/stock/check`, {
    method: 'POST',
    body: { items },
    correlationId
  });

  const vendorMap = new Map();
  for (const line of checked.data) {
    const key = line.vendorId.toString();
    if (!vendorMap.has(key)) {
      vendorMap.set(key, {
        vendorId: line.vendorId,
        storeName: line.storeName,
        items: [],
        subtotal: 0,
        status: 'pending',
        statusHistory: [{ status: 'pending', timestamp: new Date(), updatedBy: customerId }]
      });
    }
    const group = vendorMap.get(key);
    group.items.push({
      productId: line.productId,
      title: line.title,
      unitPrice: line.unitPrice,
      qty: line.qty,
      lineTotal: line.lineTotal
    });
    group.subtotal += line.lineTotal;
  }
  const subOrders = [...vendorMap.values()];
  const totalAmount = subOrders.reduce((acc, s) => acc + s.subtotal, 0);

  try {
    const order = await runInTransaction(async (session) => {
      const [created] = await Order.create(
        [
          {
            customerId,
            idempotencyKey,
            subOrders,
            totalAmount,
            currency: 'INR',
            status: 'pending_payment',
            paymentStatus: 'pending',
            paymentMethod,
            shippingAddress
          }
        ],
        session ? { session } : undefined
      );
      await emitEvent('order.created', orderCreatedPayload(created), {
        session,
        dedupeKey: `order.created:${created._id}`,
        correlationId
      });
      return created;
    });
    return { order: order.toJSON(), isReplay: false };
  } catch (err) {
    if (err.code === 11000) {
      const won = await Order.findOne({ customerId, idempotencyKey });
      if (won) return { order: won.toJSON(), isReplay: true };
    }
    throw new AppError('Order creation failed', 500, 'ORDER_CREATE_FAILED', [err.message]);
  }
}

function orderCreatedPayload(order) {
  return {
    orderId: order._id.toString(),
    customerId: order.customerId.toString(),
    totalAmount: order.totalAmount,
    currency: order.currency,
    paymentMethod: order.paymentMethod,
    subOrders: order.subOrders.map((s) => ({
      subOrderId: s._id.toString(),
      vendorId: s.vendorId.toString(),
      storeName: s.storeName,
      subtotal: s.subtotal,
      items: s.items.map((i) => ({ productId: i.productId.toString(), qty: i.qty, title: i.title, unitPrice: i.unitPrice }))
    }))
  };
}

/* ---------------------------------------------------------------------------
 * Saga reactions (orders.q consumers). Each is idempotent: conditional updates keyed on the
 * current status, so a replayed or reordered event is a harmless no-op.
 * ------------------------------------------------------------------------- */
/** Update document that sets order-level fields AND cancels every sub-order (one merged $set). */
const cancelOrderUpdate = (by, orderFields) => ({
  $set: { ...orderFields, 'subOrders.$[].status': 'cancelled' },
  $push: { 'subOrders.$[].statusHistory': { status: 'cancelled', timestamp: new Date(), updatedBy: by } }
});

export async function onPaymentSucceeded(p) {
  await Order.updateOne(
    { _id: p.orderId, status: 'pending_payment' },
    { $set: { status: 'processing', paymentStatus: 'paid', paymentId: p.paymentId } }
  );
}

export async function onPaymentFailed(p) {
  await Order.updateOne(
    { _id: p.orderId, status: 'pending_payment' },
    cancelOrderUpdate('system:payment', { status: 'payment_failed', paymentStatus: 'failed', failureReason: p.reason })
  );
  // Nothing was reserved and nothing was charged, so there is nothing to compensate.
}

export async function onStockReserved(p, envelope) {
  await Order.updateOne(
    { _id: p.orderId, status: { $in: ['pending_payment', 'processing'] } },
    { $set: { status: 'confirmed', paymentStatus: 'paid' } }
  );
  const order = await Order.findById(p.orderId);
  if (order?.status === 'confirmed') {
    await emitEvent(
      'order.confirmed',
      {
        orderId: order.id,
        customerId: order.customerId.toString(),
        subOrders: order.subOrders.map((s) => ({ subOrderId: s.id, vendorId: s.vendorId.toString(), subtotal: s.subtotal }))
      },
      { dedupeKey: `order.confirmed:${order.id}`, correlationId: envelope?.correlationId }
    );
  }
}

export async function onStockFailed(p, envelope) {
  await Order.updateOne(
    { _id: p.orderId, status: { $in: ['pending_payment', 'processing'] } },
    cancelOrderUpdate('system:stock', { status: 'cancelled', failureReason: 'STOCK_UNAVAILABLE' })
  );
  const order = await Order.findById(p.orderId);
  if (order?.status === 'cancelled') {
    await emitEvent(
      'order.cancelled',
      { orderId: order.id, customerId: order.customerId.toString(), reason: 'an item sold out before it could be reserved' },
      { dedupeKey: `order.cancelled:${order.id}`, correlationId: envelope?.correlationId }
    );
  }
}

/** payment.refunded → keep the order's money picture current (idempotent per refundId). */
export async function onPaymentRefunded(p) {
  const order = await Order.findOneAndUpdate(
    { _id: p.orderId, 'refunds.refundId': { $ne: p.refundId } },
    {
      $push: { refunds: { refundId: p.refundId, amount: p.amount, subOrderId: p.subOrderId, reason: p.reason } },
      $inc: { refundedAmount: p.amount }
    },
    { new: true }
  );
  if (!order) return; // already recorded
  const status = order.refundedAmount >= order.totalAmount ? 'refunded' : 'partially_refunded';
  await Order.updateOne({ _id: order._id }, { $set: { paymentStatus: status } });
}

/* ------------------------------------------------------------------------- */

export async function getCustomerOrders(customerId, { page = 1, limit = 10 }) {
  const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit }, { defaultLimit: 10 });
  const [orders, total] = await Promise.all([
    Order.find({ customerId }).sort({ createdAt: -1 }).skip(skip).limit(safeLimit),
    Order.countDocuments({ customerId })
  ]);
  return { orders: orders.map((o) => o.toJSON()), page: safePage, limit: safeLimit, total };
}

export async function getOrderById(orderId, requestingUser) {
  const order = await Order.findById(orderId);
  if (!order) throw notFound('Order not found', 'ORDER_NOT_FOUND');

  const isOwner = requestingUser && requestingUser.id === order.customerId.toString();
  const isAdmin = requestingUser && requestingUser.role === 'admin';
  if (!isAdmin && !isOwner) throw notFound('Order not found', 'ORDER_NOT_FOUND');
  return order.toJSON();
}

export async function getVendorOrders(userId, { status, page = 1, limit = 10 }, correlationId) {
  const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit }, { defaultLimit: 10 });
  const vendor = await getVendorByUserId(userId, correlationId);
  if (!vendor) return { orders: [], page: safePage, limit: safeLimit, total: 0 };

  // Vendors only ever see PAID, stock-reserved orders.
  const query = { 'subOrders.vendorId': vendor.id, status: 'confirmed' };
  if (status) query['subOrders.status'] = status;

  const [orders, total] = await Promise.all([
    Order.find(query).sort({ createdAt: -1 }).skip(skip).limit(safeLimit),
    Order.countDocuments(query)
  ]);

  const vendorSubOrders = [];
  for (const o of orders) {
    for (const sub of o.subOrders) {
      if (sub.vendorId.toString() === vendor.id && (!status || sub.status === status)) {
        vendorSubOrders.push({
          orderId: o._id.toString(),
          subOrderId: sub._id.toString(),
          storeName: sub.storeName,
          items: sub.items,
          subtotal: sub.subtotal,
          status: sub.status,
          statusHistory: sub.statusHistory,
          trackingNumber: sub.trackingNumber,
          carrier: sub.carrier,
          shippingAddress: o.shippingAddress,
          paymentStatus: o.paymentStatus,
          createdAt: o.createdAt
        });
      }
    }
  }
  return { orders: vendorSubOrders, page: safePage, limit: safeLimit, total };
}

/**
 * Apply one sub-order transition and publish the resulting domain events in the same
 * transaction. `actor` is only used for the audit trail.
 */
async function transitionSubOrder(order, subOrder, newStatus, { actor, trackingNumber, carrier, reason, correlationId }) {
  const allowed = VALID_TRANSITIONS[subOrder.status] || [];
  if (!allowed.includes(newStatus)) {
    throw conflict(
      `Invalid status transition from ${subOrder.status} to ${newStatus}. Allowed transitions: ${allowed.join(', ') || 'none'}`,
      'INVALID_STATUS_TRANSITION'
    );
  }
  if (order.status !== 'confirmed') {
    throw conflict(`Order is ${order.status}; sub-orders can only be changed once payment and stock are confirmed`, 'ORDER_NOT_CONFIRMED');
  }

  subOrder.status = newStatus;
  subOrder.statusHistory.push({ status: newStatus, timestamp: new Date(), updatedBy: actor });
  if (newStatus === 'shipped') {
    if (trackingNumber) subOrder.trackingNumber = trackingNumber;
    if (carrier) subOrder.carrier = carrier;
  }
  if (newStatus === 'delivered') subOrder.deliveredAt = new Date();
  if (order.subOrders.every((s) => s.status === 'cancelled')) order.status = 'cancelled';

  const base = {
    orderId: order.id,
    subOrderId: subOrder.id,
    vendorId: subOrder.vendorId.toString(),
    customerId: order.customerId.toString(),
    storeName: subOrder.storeName
  };

  await runInTransaction(async (session) => {
    await order.save(session ? { session } : undefined);
    await emitEvent(
      'suborder.status_changed',
      { ...base, status: newStatus, trackingNumber: subOrder.trackingNumber },
      { session, dedupeKey: `suborder.status_changed:${subOrder.id}:${newStatus}`, correlationId }
    );
    if (newStatus === 'cancelled') {
      await emitEvent(
        'suborder.cancelled',
        {
          ...base,
          amount: subOrder.subtotal,
          reason: reason || 'SUBORDER_CANCELLED',
          items: subOrder.items.map((i) => ({ productId: i.productId.toString(), qty: i.qty }))
        },
        { session, dedupeKey: `suborder.cancelled:${subOrder.id}`, correlationId }
      );
    }
    if (newStatus === 'delivered') {
      await emitEvent(
        'suborder.delivered',
        { ...base, deliveredAt: subOrder.deliveredAt.toISOString() },
        { session, dedupeKey: `suborder.delivered:${subOrder.id}`, correlationId }
      );
    }
  });
  return order.toJSON();
}

export async function updateSubOrderStatus(userId, orderId, subOrderId, newStatus, correlationId, extra = {}) {
  const vendor = await getVendorByUserId(userId, correlationId);
  if (!vendor) throw forbidden('Vendor profile required', 'VENDOR_NOT_FOUND');

  const order = await Order.findById(orderId);
  if (!order) throw notFound('Order not found', 'ORDER_NOT_FOUND');
  const subOrder = order.subOrders.id(subOrderId);
  if (!subOrder) throw notFound('Sub-order not found', 'SUBORDER_NOT_FOUND');

  if (subOrder.vendorId.toString() !== vendor.id) {
    throw forbidden('Cannot update sub-orders belonging to another vendor', 'FORBIDDEN');
  }
  return transitionSubOrder(order, subOrder, newStatus, {
    actor: userId,
    trackingNumber: extra.trackingNumber,
    carrier: extra.carrier,
    reason: 'CANCELLED_BY_VENDOR',
    correlationId
  });
}

/** Customer may cancel a sub-order the vendor has not yet packed. Stock is released and money refunded by events. */
export async function customerCancelSubOrder(customerId, orderId, subOrderId, correlationId) {
  const order = await Order.findById(orderId);
  if (!order || order.customerId.toString() !== customerId) throw notFound('Order not found', 'ORDER_NOT_FOUND');
  const subOrder = order.subOrders.id(subOrderId);
  if (!subOrder) throw notFound('Sub-order not found', 'SUBORDER_NOT_FOUND');
  if (!['pending', 'confirmed'].includes(subOrder.status)) {
    throw conflict('This part of the order is already packed or shipped and can no longer be cancelled', 'INVALID_STATUS_TRANSITION');
  }
  return transitionSubOrder(order, subOrder, 'cancelled', {
    actor: customerId,
    reason: 'CANCELLED_BY_CUSTOMER',
    correlationId
  });
}

export async function getAdminOrders({ status, page = 1, limit = 10 }) {
  const query = {};
  if (status) query['subOrders.status'] = status;

  const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit }, { defaultLimit: 10 });
  const [orders, total] = await Promise.all([
    Order.find(query).sort({ createdAt: -1 }).skip(skip).limit(safeLimit),
    Order.countDocuments(query)
  ]);
  return { orders: orders.map((o) => o.toJSON()), page: safePage, limit: safeLimit, total };
}

export async function getStats() {
  const [totalOrders, allOrders] = await Promise.all([Order.countDocuments(), Order.find({}, 'totalAmount status subOrders')]);

  let totalRevenuePaise = 0;
  let totalSubOrders = 0;
  const statusCounts = { pending: 0, confirmed: 0, packed: 0, shipped: 0, delivered: 0, cancelled: 0 };
  const orderStatusCounts = { pending_payment: 0, processing: 0, confirmed: 0, payment_failed: 0, cancelled: 0 };

  for (const o of allOrders) {
    orderStatusCounts[o.status] = (orderStatusCounts[o.status] || 0) + 1;
    if (o.status === 'confirmed') totalRevenuePaise += o.totalAmount || 0;
    totalSubOrders += o.subOrders?.length || 0;
    for (const sub of o.subOrders || []) {
      if (statusCounts[sub.status] !== undefined) statusCounts[sub.status]++;
    }
  }

  const recentOrders = await Order.find().sort({ createdAt: -1 }).limit(5);
  return {
    totalOrders,
    totalSubOrders,
    totalRevenuePaise,
    statusCounts,
    orderStatusCounts,
    recentOrders: recentOrders.map((o) => o.toJSON())
  };
}

export async function getVendorStats(vendorId) {
  const orders = await Order.find({ 'subOrders.vendorId': vendorId, status: 'confirmed' }).sort({ createdAt: -1 });
  let totalSalesPaise = 0;
  let totalSubOrders = 0;
  let pendingOrders = 0;
  const recentOrders = [];

  for (const o of orders) {
    for (const sub of o.subOrders) {
      if (sub.vendorId.toString() === vendorId) {
        if (sub.status !== 'cancelled') {
          totalSalesPaise += sub.subtotal;
          totalSubOrders++;
        }
        if (sub.status === 'pending') pendingOrders++;
        if (recentOrders.length < 5) {
          recentOrders.push({
            orderId: o._id.toString(),
            subOrderId: sub._id.toString(),
            subtotal: sub.subtotal,
            status: sub.status,
            createdAt: o.createdAt
          });
        }
      }
    }
  }
  return { totalSalesPaise, totalSubOrders, pendingOrders, recentOrders };
}

export async function getCustomerStats(customerId) {
  const orders = await Order.find({ customerId }).sort({ createdAt: -1 });
  let activeOrders = 0;
  for (const o of orders) {
    const isActive =
      ['pending_payment', 'processing'].includes(o.status) ||
      (o.status === 'confirmed' && o.subOrders.some((s) => s.status !== 'delivered' && s.status !== 'cancelled'));
    if (isActive) activeOrders++;
  }
  return { totalOrders: orders.length, activeOrders, recentOrders: orders.slice(0, 5).map((o) => o.toJSON()) };
}

export async function hasCustomerPurchasedProduct(customerId, productId) {
  if (!customerId || !productId) return false;
  const hit = await Order.exists({
    customerId,
    status: 'confirmed',
    'subOrders.items.productId': productId
  });
  return Boolean(hit);
}
