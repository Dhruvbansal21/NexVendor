import mongoose from 'mongoose';
import { logger, emitEvent, conflict, parsePagination } from '@marketplace/shared';
import { LedgerEntry, Adjustment } from '../models/Ledger.js';
import { Payout, PayoutRun } from '../models/Payout.js';
import { getProvider } from '../providers/index.js';
import { getVendor } from '../lib/vendorClient.js';
import { computePayout } from '../lib/money.js';

/**
 * Settlement run. Safe to call repeatedly and concurrently:
 *   1. The HTTP call is keyed by Idempotency-Key (PayoutRun) → same key, same stored result.
 *   2. Ledger entries are CLAIMED with a single updateMany (releasable → payout_pending, stamped
 *      with the payoutId). Two overlapping runs cannot claim the same entry, so money is never
 *      paid twice even without the HTTP key.
 *   3. The provider transfer is keyed by payoutId, so retrying a half-finished payout is harmless.
 */
export async function runPayouts({ until, vendorId = null, idempotencyKey = null, runBy = 'system', correlationId = null }) {
  if (idempotencyKey) {
    const prior = await PayoutRun.findOne({ key: idempotencyKey });
    if (prior?.status === 'done') return { ...prior.result, replayed: true };
    if (prior?.status === 'running') throw conflict('A payout run with this Idempotency-Key is already in progress', 'PAYOUT_RUN_IN_PROGRESS');
    try {
      await PayoutRun.create({ key: idempotencyKey });
    } catch (err) {
      if (err.code === 11000) throw conflict('A payout run with this Idempotency-Key is already in progress', 'PAYOUT_RUN_IN_PROGRESS');
      throw err;
    }
  }

  const cutoff = until ? new Date(until) : new Date();
  await recoverStuckPayouts(correlationId);

  const filter = { status: 'releasable', holdUntil: { $lte: cutoff } };
  if (vendorId) filter.vendorId = vendorId;
  const vendorIds = await LedgerEntry.distinct('vendorId', filter);

  const results = [];
  for (const vId of vendorIds) {
    try {
      const payout = await payoutVendor(vId, cutoff, { runBy, correlationId });
      if (payout) results.push(payout);
    } catch (err) {
      logger.error({ err: err.message, vendorId: String(vId) }, '[Payouts] vendor payout errored; entries left for next run');
    }
  }

  const summary = {
    runAt: new Date().toISOString(),
    until: cutoff.toISOString(),
    payoutsCreated: results.length,
    totalNetPaise: results.filter((p) => p.status === 'paid').reduce((s, p) => s + p.netAmount, 0),
    payouts: results
  };

  if (idempotencyKey) {
    await PayoutRun.updateOne({ key: idempotencyKey }, { $set: { status: 'done', result: JSON.parse(JSON.stringify(summary)) } });
  }
  return summary;
}

async function payoutVendor(vendorId, cutoff, { runBy, correlationId }) {
  const vendor = await getVendor(vendorId, correlationId);
  // Suspended / un-verified vendors: funds stay in escrow.
  if (vendor.status !== 'verified') {
    logger.info({ vendorId: String(vendorId), status: vendor.status }, '[Payouts] vendor not verified, holding funds');
    return null;
  }

  // Atomic claim — only one run can win each entry.
  const payoutId = new mongoose.Types.ObjectId();
  const claim = await LedgerEntry.updateMany(
    { vendorId, status: 'releasable', holdUntil: { $lte: cutoff } },
    { $set: { status: 'payout_pending', payoutId } }
  );
  if (claim.modifiedCount === 0) return null;

  const entries = await LedgerEntry.find({ payoutId });
  const adjustments = (await Adjustment.find({ vendorId, remaining: { $gt: 0 } }).sort({ createdAt: 1 })).map((a) => ({
    id: a._id,
    remaining: a.remaining
  }));
  const calc = computePayout(entries.map((e) => e.toObject()), adjustments);

  // Reserve the adjustment debt we intend to recover (conditional, so it can't go negative).
  const reserved = [];
  for (const al of calc.allocations) {
    const r = await Adjustment.updateOne({ _id: al.adjustmentId, remaining: { $gte: al.amount } }, { $inc: { remaining: -al.amount } });
    if (r.modifiedCount === 1) reserved.push(al);
  }
  const applied = reserved.reduce((s, a) => s + a.amount, 0);
  const net = calc.netAmount + (calc.adjustments - applied);

  const payout = await Payout.create({
    _id: payoutId,
    vendorId,
    periodStart: new Date(Math.min(...entries.map((e) => (e.deliveredAt || e.createdAt).getTime()))),
    periodEnd: cutoff,
    grossAmount: calc.grossAmount,
    commission: calc.commission,
    refunds: calc.refunds,
    commissionReversed: calc.commissionReversed,
    adjustments: applied,
    netAmount: net,
    status: 'processing',
    destination: vendor.payoutAccountId || `acct_demo_${vendorId}`,
    entryIds: entries.map((e) => e._id),
    allocations: reserved,
    runBy
  });

  return finalizePayout(payout, correlationId);
}

/** Send the money (or record a zero-net settlement) and move the ledger forward — or compensate. */
async function finalizePayout(payout, correlationId) {
  try {
    let transferId = null;
    if (payout.netAmount > 0) {
      const t = await getProvider().transfer({
        amount: payout.netAmount,
        destination: payout.destination,
        idempotencyKey: payout._id.toString(),
        description: `NexVendor payout ${payout._id}`
      });
      transferId = t.transferId;
    }
    await Payout.updateOne({ _id: payout._id }, { $set: { status: 'paid', transferId, paidAt: new Date() } });
    await LedgerEntry.updateMany({ payoutId: payout._id, status: 'payout_pending' }, { $set: { status: 'paid_out' } });
    await emitEvent(
      'payout.completed',
      { payoutId: payout._id.toString(), vendorId: payout.vendorId.toString(), netAmount: payout.netAmount, transferId },
      { dedupeKey: `payout.completed:${payout._id}`, correlationId }
    );
    logger.info({ payoutId: String(payout._id), net: payout.netAmount }, '[Payouts] payout completed');
  } catch (err) {
    // COMPENSATION: give the entries and the adjustment debt back so the next run retries.
    logger.error({ err: err.message, payoutId: String(payout._id) }, '[Payouts] transfer failed, compensating');
    await Payout.updateOne({ _id: payout._id }, { $set: { status: 'failed', failureReason: String(err.message).slice(0, 300) } });
    await LedgerEntry.updateMany({ payoutId: payout._id, status: 'payout_pending' }, { $set: { status: 'releasable', payoutId: null } });
    for (const al of payout.allocations || []) {
      await Adjustment.updateOne({ _id: al.adjustmentId }, { $inc: { remaining: al.amount } });
    }
    await emitEvent(
      'payout.failed',
      { payoutId: payout._id.toString(), vendorId: payout.vendorId.toString(), reason: err.message },
      { dedupeKey: `payout.failed:${payout._id}`, correlationId }
    );
  }
  return (await Payout.findById(payout._id)).toJSON();
}

/** A crash between claim and transfer leaves a 'processing' payout; finish it (transfer is idempotent). */
export async function recoverStuckPayouts(correlationId) {
  const stuck = await Payout.find({ status: 'processing', updatedAt: { $lt: new Date(Date.now() - 2 * 60_000) } });
  for (const p of stuck) {
    logger.warn({ payoutId: String(p._id) }, '[Payouts] recovering stuck payout');
    await finalizePayout(p, correlationId);
  }
}

export async function listPayouts({ vendorId, status, page = 1, limit = 20 }) {
  const q = {};
  if (vendorId) q.vendorId = vendorId;
  if (status) q.status = status;
  const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit }, { defaultLimit: 20 });
  const [rows, total] = await Promise.all([
    Payout.find(q).sort({ createdAt: -1 }).skip(skip).limit(safeLimit),
    Payout.countDocuments(q)
  ]);
  return { payouts: rows.map((r) => r.toJSON()), page: safePage, limit: safeLimit, total };
}
