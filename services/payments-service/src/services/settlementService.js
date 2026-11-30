import mongoose from 'mongoose';
import { parsePagination } from '@marketplace/shared';
import { Payment } from '../models/Payment.js';
import { LedgerEntry, Adjustment } from '../models/Ledger.js';
import { Refund } from '../models/Refund.js';
import { Payout } from '../models/Payout.js';
import { vendorNet } from '../lib/money.js';

const sum = (rows, key) => rows.reduce((s, r) => s + (r[key] || 0), 0);

/** Platform-wide money position. Everything in integer paise. */
export async function getSettlementSummary({ from, to } = {}) {
  const range = {};
  if (from) range.$gte = new Date(from);
  if (to) range.$lte = new Date(to);
  const dateFilter = Object.keys(range).length ? { createdAt: range } : {};

  const [payments, refunds, entries, payouts, adjustments] = await Promise.all([
    Payment.find({ status: { $ne: 'failed' }, ...dateFilter }).lean(),
    Refund.find({ status: 'completed', ...dateFilter }).lean(),
    LedgerEntry.find(dateFilter).lean(),
    Payout.find({ status: 'paid', ...dateFilter }).lean(),
    Adjustment.find().lean()
  ]);

  const captured = sum(payments, 'amount');
  const refunded = sum(refunds, 'amount');
  const commissionGross = sum(entries, 'commission');
  const commissionReversed = sum(refunds, 'commissionReversed');

  const byStatus = {};
  for (const e of entries) {
    byStatus[e.status] ??= { count: 0, vendorNet: 0 };
    byStatus[e.status].count += 1;
    byStatus[e.status].vendorNet += vendorNet(e);
  }

  const perVendor = new Map();
  for (const e of entries) {
    const k = e.vendorId.toString();
    const v = perVendor.get(k) || { vendorId: k, gross: 0, commission: 0, refunded: 0, held: 0, releasable: 0, paidOut: 0 };
    v.gross += e.gross;
    v.commission += e.commission - e.commissionReversed;
    v.refunded += e.refundedGross;
    const net = vendorNet(e);
    if (e.status === 'held') v.held += net;
    if (e.status === 'releasable' || e.status === 'payout_pending') v.releasable += net;
    perVendor.set(k, v);
  }
  for (const p of payouts) {
    const v = perVendor.get(p.vendorId.toString());
    if (v) v.paidOut += p.netAmount;
  }

  return {
    capturedPaise: captured,
    refundedPaise: refunded,
    netRevenuePaise: captured - refunded,
    platformCommissionPaise: commissionGross - commissionReversed,
    escrowHeldPaise: byStatus.held?.vendorNet || 0,
    releasablePaise: (byStatus.releasable?.vendorNet || 0) + (byStatus.payout_pending?.vendorNet || 0),
    paidOutPaise: sum(payouts, 'netAmount'),
    outstandingAdjustmentsPaise: sum(adjustments, 'remaining'),
    ledgerByStatus: byStatus,
    vendors: [...perVendor.values()]
  };
}

/**
 * Reconciliation: proves the books balance. Every check is a statement that must hold
 * if no money was created or destroyed anywhere in the capture → escrow → refund → payout chain.
 */
export async function reconcile() {
  const [payments, refunds, entries, payouts, adjustments] = await Promise.all([
    Payment.find({ status: { $ne: 'failed' } }).lean(),
    Refund.find({ status: 'completed' }).lean(),
    LedgerEntry.find().lean(),
    Payout.find({ status: 'paid' }).lean(),
    Adjustment.find().lean()
  ]);
  const checks = [];

  // 1. Each payment equals the sum of its ledger entries.
  const entriesByPayment = new Map();
  for (const e of entries) {
    const k = e.paymentId.toString();
    entriesByPayment.set(k, (entriesByPayment.get(k) || 0) + e.gross);
  }
  const mismatched = payments.filter((p) => entriesByPayment.get(p._id.toString()) !== p.amount).map((p) => p._id.toString());
  checks.push({ name: 'payment amount == Σ ledger gross', passed: mismatched.length === 0, detail: { mismatched } });

  // 2. Refund rows agree with the payment aggregates.
  const refundByPayment = new Map();
  for (const r of refunds) {
    const k = r.paymentId.toString();
    refundByPayment.set(k, (refundByPayment.get(k) || 0) + r.amount);
  }
  const refundMismatch = payments
    .filter((p) => (refundByPayment.get(p._id.toString()) || 0) !== p.refundedAmount)
    .map((p) => p._id.toString());
  checks.push({ name: 'payment.refundedAmount == Σ completed refunds', passed: refundMismatch.length === 0, detail: { refundMismatch } });

  // 3. Conservation of money:  captured − refunded == platform commission + vendor net.
  const captured = sum(payments, 'amount');
  const refunded = sum(refunds, 'amount');
  const commissionNet = sum(entries, 'commission') - sum(refunds, 'commissionReversed');
  const vendorNetTotal =
    sum(entries, 'gross') - sum(entries, 'commission') - (refunded - sum(refunds, 'commissionReversed'));
  checks.push({
    name: 'captured − refunded == platform commission + vendor net',
    passed: captured - refunded === commissionNet + vendorNetTotal,
    detail: { captured, refunded, commissionNet, vendorNetTotal }
  });

  // 4. Vendor liability: everything vendors earned == transferred + still-owed − debts.
  const transferred = sum(payouts, 'netAmount');
  const unpaidNet = entries.filter((e) => e.status !== 'paid_out').reduce((s, e) => s + vendorNet(e), 0);
  const debts = sum(adjustments, 'remaining');
  checks.push({
    name: 'vendor net == paid out + unpaid ledger − outstanding adjustments',
    passed: vendorNetTotal === transferred + unpaidNet - debts,
    detail: { vendorNetTotal, transferred, unpaidNet, debts }
  });

  // 5. No negative or non-integer money anywhere.
  const bad = [...entries.map((e) => e.gross), ...payouts.map((p) => p.netAmount)].filter((n) => !Number.isInteger(n) || n < 0);
  checks.push({ name: 'all amounts are non-negative integer paise', passed: bad.length === 0, detail: { bad } });

  return { balanced: checks.every((c) => c.passed), checkedAt: new Date().toISOString(), checks };
}

/** Per-vendor earnings card for the vendor dashboard. */
export async function getVendorEarnings(vendorId) {
  const [entries, payouts, adjustments] = await Promise.all([
    LedgerEntry.find({ vendorId }).lean(),
    Payout.find({ vendorId }).sort({ createdAt: -1 }).limit(10).lean(),
    Adjustment.find({ vendorId, remaining: { $gt: 0 } }).lean()
  ]);

  const out = {
    lifetimeGrossPaise: 0,
    commissionPaidPaise: 0,
    refundedPaise: 0,
    heldInEscrowPaise: 0,
    availableForPayoutPaise: 0,
    paidOutPaise: 0,
    outstandingAdjustmentsPaise: sum(adjustments, 'remaining')
  };
  for (const e of entries) {
    out.lifetimeGrossPaise += e.gross;
    out.commissionPaidPaise += e.commission - e.commissionReversed;
    out.refundedPaise += e.refundedGross;
    const net = vendorNet(e);
    if (e.status === 'held') out.heldInEscrowPaise += net;
    if (e.status === 'releasable' || e.status === 'payout_pending') out.availableForPayoutPaise += net;
  }
  const paid = await Payout.aggregate([
    { $match: { vendorId: new mongoose.Types.ObjectId(vendorId), status: 'paid' } },
    { $group: { _id: null, total: { $sum: '$netAmount' } } }
  ]);
  out.paidOutPaise = paid[0]?.total || 0;

  return {
    ...out,
    recentPayouts: payouts.map((p) => ({
      id: p._id.toString(),
      grossAmount: p.grossAmount,
      commission: p.commission,
      refunds: p.refunds,
      adjustments: p.adjustments,
      netAmount: p.netAmount,
      status: p.status,
      transferId: p.transferId,
      periodEnd: p.periodEnd,
      paidAt: p.paidAt
    }))
  };
}

/** Daily GMV / commission / refunds series for the admin charts. */
export async function getAnalytics({ days = 30 } = {}) {
  const since = new Date(Date.now() - Number(days) * 86_400_000);
  const day = (d) => d.toISOString().slice(0, 10);
  const series = new Map();
  for (let i = Number(days) - 1; i >= 0; i -= 1) {
    series.set(day(new Date(Date.now() - i * 86_400_000)), { date: day(new Date(Date.now() - i * 86_400_000)), gmv: 0, commission: 0, refunds: 0 });
  }
  const [payments, refunds, entries] = await Promise.all([
    Payment.find({ status: { $ne: 'failed' }, createdAt: { $gte: since } }).lean(),
    Refund.find({ status: 'completed', createdAt: { $gte: since } }).lean(),
    LedgerEntry.find({ createdAt: { $gte: since } }).lean()
  ]);
  for (const p of payments) series.get(day(p.createdAt)) && (series.get(day(p.createdAt)).gmv += p.amount);
  for (const r of refunds) series.get(day(r.createdAt)) && (series.get(day(r.createdAt)).refunds += r.amount);
  for (const e of entries) series.get(day(e.createdAt)) && (series.get(day(e.createdAt)).commission += e.commission);
  return { days: Number(days), series: [...series.values()] };
}

export async function listLedger({ vendorId, status, page = 1, limit = 25 }) {
  const q = {};
  if (vendorId) q.vendorId = vendorId;
  if (status) q.status = status;
  const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit }, { defaultLimit: 25 });
  const [rows, total] = await Promise.all([
    LedgerEntry.find(q).sort({ createdAt: -1 }).skip(skip).limit(safeLimit),
    LedgerEntry.countDocuments(q)
  ]);
  return { entries: rows.map((r) => r.toJSON()), page: safePage, limit: safeLimit, total };
}
