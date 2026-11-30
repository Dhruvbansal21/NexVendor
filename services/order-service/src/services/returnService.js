import { Order } from '../models/Order.js';
import { ReturnRequest } from '../models/ReturnRequest.js';
import {
  notFound,
  forbidden,
  conflict,
  internalRequest,
  emitEvent,
  runInTransaction
} from '@marketplace/shared';

const RETURN_WINDOW_DAYS = () => Number(process.env.RETURN_WINDOW_DAYS ?? 7);
const VENDOR_URL = () => process.env.VENDOR_URL || 'http://127.0.0.1:4002';

const OPEN_STATES = ['requested', 'approved', 'disputed', 'resolved_refund', 'refunded'];

async function vendorOf(userId, correlationId) {
  try {
    const res = await internalRequest(`${VENDOR_URL()}/internal/vendors/by-user/${userId}`, { correlationId });
    return res.data;
  } catch (err) {
    if (err.statusCode === 404) return null;
    throw err;
  }
}

/** Customer: open a return on a DELIVERED sub-order, inside the return window. Amount is computed server-side. */
export async function createReturn(customerId, { orderId, subOrderId, reason, items }, correlationId) {
  const order = await Order.findById(orderId);
  if (!order || order.customerId.toString() !== customerId) throw notFound('Order not found', 'ORDER_NOT_FOUND');
  const sub = order.subOrders.id(subOrderId);
  if (!sub) throw notFound('Sub-order not found', 'SUBORDER_NOT_FOUND');

  if (sub.status !== 'delivered') {
    throw conflict('Only delivered items can be returned', 'RETURN_NOT_ALLOWED');
  }
  const deadline = new Date((sub.deliveredAt || sub.updatedAt || new Date()).getTime() + RETURN_WINDOW_DAYS() * 86_400_000);
  if (Date.now() > deadline.getTime()) {
    throw conflict(`The ${RETURN_WINDOW_DAYS()}-day return window has closed`, 'RETURN_WINDOW_CLOSED');
  }

  const prior = await ReturnRequest.find({ subOrderId, status: { $in: OPEN_STATES } });
  const alreadyReturned = new Map();
  for (const r of prior) for (const i of r.items) alreadyReturned.set(String(i.productId), (alreadyReturned.get(String(i.productId)) || 0) + i.qty);

  // Aggregate requested quantities per product so duplicate lines cannot bypass available-qty checks.
  const requestedByProduct = new Map();
  for (const want of items) {
    requestedByProduct.set(want.productId, (requestedByProduct.get(want.productId) || 0) + want.qty);
  }

  const lines = [];
  let amount = 0;
  for (const [productId, qty] of requestedByProduct) {
    const matchingItems = sub.items.filter((i) => i.productId.toString() === productId);
    if (matchingItems.length === 0) throw conflict(`Product ${productId} is not part of this sub-order`, 'RETURN_ITEM_INVALID');
    const item = matchingItems[0];
    const purchasedQty = matchingItems.reduce((sum, i) => sum + i.qty, 0);
    const available = purchasedQty - (alreadyReturned.get(productId) || 0);
    if (qty > available) {
      throw conflict(`Only ${available} unit(s) of "${item.title}" can still be returned`, 'RETURN_QTY_EXCEEDED');
    }
    lines.push({ productId: item.productId, title: item.title, unitPrice: item.unitPrice, qty });
    amount += item.unitPrice * qty;
  }

  const created = await runInTransaction(async (session) => {
    const [ret] = await ReturnRequest.create(
      [{ orderId, subOrderId, customerId, vendorId: sub.vendorId, items: lines, amount, reason }],
      session ? { session } : undefined
    );
    await emitEvent(
      'return.requested',
      {
        returnId: ret.id,
        orderId,
        subOrderId,
        vendorId: sub.vendorId.toString(),
        customerId,
        amount,
        reason
      },
      { session, dedupeKey: `return.requested:${ret.id}`, correlationId }
    );
    return ret;
  });
  return created.toJSON();
}

export async function listMyReturns(customerId) {
  const rows = await ReturnRequest.find({ customerId }).sort({ createdAt: -1 }).limit(100);
  return rows.map((r) => r.toJSON());
}

export async function listVendorReturns(userId, correlationId) {
  const vendor = await vendorOf(userId, correlationId);
  if (!vendor) return [];
  const rows = await ReturnRequest.find({ vendorId: vendor.id }).sort({ createdAt: -1 }).limit(100);
  return rows.map((r) => r.toJSON());
}

/** Vendor: approve (⇒ automatic refund) or reject (customer may then dispute). */
export async function decideReturn(userId, returnId, { decision, note }, correlationId) {
  const vendor = await vendorOf(userId, correlationId);
  if (!vendor) throw forbidden('Vendor profile required', 'VENDOR_NOT_FOUND');

  const existing = await ReturnRequest.findById(returnId);
  if (!existing) throw notFound('Return not found', 'RETURN_NOT_FOUND');
  if (existing.vendorId.toString() !== vendor.id) throw forbidden('Not your return', 'FORBIDDEN');

  const next = decision === 'approve' ? 'approved' : 'rejected';
  const updated = await runInTransaction(async (session) => {
    const opts = session ? { session } : {};
    const ret = await ReturnRequest.findOneAndUpdate(
      { _id: returnId, status: 'requested' },
      { $set: { status: next, vendorNote: note } },
      { new: true, ...opts }
    );
    if (!ret) return null;

    await emitEvent(
      'return.decided',
      { returnId, orderId: ret.orderId.toString(), customerId: ret.customerId.toString(), decision: next, amount: ret.amount },
      { session, dedupeKey: `return.decided:${returnId}`, correlationId }
    );
    if (next === 'approved') {
      await emitEvent(
        'refund.requested',
        {
          returnId,
          orderId: ret.orderId.toString(),
          subOrderId: ret.subOrderId.toString(),
          amount: ret.amount,
          reason: 'RETURN_APPROVED'
        },
        { session, dedupeKey: `refund.requested:${returnId}`, correlationId }
      );
    }
    return ret;
  });
  if (!updated) throw conflict(`Return is already ${existing.status}`, 'INVALID_RETURN_STATE');
  return updated.toJSON();
}

/** Customer: escalate a REJECTED return to the admin. */
export async function openDispute(customerId, returnId, reason, correlationId) {
  const existing = await ReturnRequest.findById(returnId);
  if (!existing || existing.customerId.toString() !== customerId) throw notFound('Return not found', 'RETURN_NOT_FOUND');

  const updated = await runInTransaction(async (session) => {
    const opts = session ? { session } : {};
    const ret = await ReturnRequest.findOneAndUpdate(
      { _id: returnId, status: 'rejected' },
      { $set: { status: 'disputed', disputeReason: reason } },
      { new: true, ...opts }
    );
    if (!ret) return null;
    await emitEvent(
      'dispute.opened',
      { returnId, orderId: ret.orderId.toString(), amount: ret.amount },
      { session, dedupeKey: `dispute.opened:${returnId}`, correlationId }
    );
    return ret;
  });
  if (!updated) throw conflict('Only a rejected return can be disputed', 'INVALID_RETURN_STATE');
  return updated.toJSON();
}

export async function listDisputes({ status = 'disputed' } = {}) {
  const rows = await ReturnRequest.find(status === 'all' ? { status: { $in: ['disputed', 'resolved_refund', 'resolved_rejected', 'refunded'] }, 'resolution.decision': { $ne: null } } : { status }).sort({ updatedAt: -1 }).limit(100);
  return rows.map((r) => r.toJSON());
}

/** Admin: final say. A granted dispute triggers the same refund pipeline as an approved return. */
export async function resolveDispute(adminId, returnId, { decision, note, amount }, correlationId) {
  const existing = await ReturnRequest.findById(returnId);
  if (!existing) throw notFound('Return not found', 'RETURN_NOT_FOUND');
  const refundAmount = amount ?? existing.amount;
  if (decision === 'refund' && refundAmount > existing.amount) {
    throw conflict(`Refund cannot exceed the returned goods value (${existing.amount} paise)`, 'REFUND_EXCEEDS_RETURN');
  }

  const next = decision === 'refund' ? 'resolved_refund' : 'resolved_rejected';
  const updated = await runInTransaction(async (session) => {
    const opts = session ? { session } : {};
    const ret = await ReturnRequest.findOneAndUpdate(
      { _id: returnId, status: 'disputed' },
      {
        $set: {
          status: next,
          resolution: { decision, note, amount: decision === 'refund' ? refundAmount : 0, resolvedBy: adminId, resolvedAt: new Date() }
        }
      },
      { new: true, ...opts }
    );
    if (!ret) return null;
    const resolutionText = decision === 'refund' ? `refund of ${refundAmount} paise granted` : 'rejected';
    await emitEvent(
      'dispute.resolved',
      {
        returnId,
        orderId: ret.orderId.toString(),
        customerId: ret.customerId.toString(),
        vendorId: ret.vendorId.toString(),
        resolution: resolutionText
      },
      { session, dedupeKey: `dispute.resolved:${returnId}`, correlationId }
    );
    if (decision === 'refund') {
      await emitEvent(
        'refund.requested',
        {
          returnId,
          orderId: ret.orderId.toString(),
          subOrderId: ret.subOrderId.toString(),
          amount: refundAmount,
          reason: 'DISPUTE_RESOLVED_FOR_CUSTOMER'
        },
        { session, dedupeKey: `refund.requested:${returnId}`, correlationId }
      );
    }
    return ret;
  });
  if (!updated) throw conflict('Dispute is not open', 'INVALID_RETURN_STATE');
  return updated.toJSON();
}

/** refund.completed → close the loop on the return. */
export async function onRefundCompleted(p) {
  if (!p.returnId) return;
  await ReturnRequest.updateOne(
    { _id: p.returnId, status: { $in: ['approved', 'resolved_refund'] } },
    { $set: { status: 'refunded', refundedAt: new Date() } }
  );
}
