/**
 * Settlement arithmetic. ALL amounts are integer paise. No floating-point balances.
 *
 * Rounding rule: commission is rounded half-up to the nearest paisa at the time of sale
 * and stored on the ledger entry, so later changes to a vendor's commission % never
 * rewrite history.
 */

/** Commission % may have up to 2 decimals (e.g. 12.5). Work in basis points to stay integral. */
export function toBasisPoints(pct) {
  const num = Number(pct);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    throw new RangeError(`Expected commission percentage between 0 and 100, got ${pct}`);
  }
  return Math.round(num * 100);
}

export function assertPaise(n) {
  if (!Number.isInteger(n) || n < 0) {
    throw new TypeError(`Expected non-negative integer paise, got ${n}`);
  }
}

export function commissionFor(grossPaise, pct) {
  assertPaise(grossPaise);
  return Math.round((grossPaise * toBasisPoints(pct)) / 10000);
}

/**
 * Commission to hand back when `refundPaise` of an entry is refunded.
 * A refund that exhausts the entry returns EXACTLY the commission still outstanding,
 * so partial refunds can never over- or under-reverse in total.
 */
export function commissionReversal(entry, refundPaise) {
  assertPaise(refundPaise);
  const remainingGross = entry.gross - entry.refundedGross;
  if (refundPaise > remainingGross) {
    throw new RangeError(`refund ${refundPaise} exceeds refundable ${remainingGross}`);
  }
  const outstanding = entry.commission - entry.commissionReversed;
  if (refundPaise === remainingGross) return outstanding;
  const proportional = Math.round((refundPaise * toBasisPoints(entry.commissionPct)) / 10000);
  return Math.min(proportional, outstanding);
}

/** What the vendor is owed for one entry after refunds. */
export function vendorNet(entry) {
  return entry.gross - entry.commission - (entry.refundedGross - entry.commissionReversed);
}

/**
 * Payout maths for a set of ledger entries plus outstanding adjustment debts.
 *
 *   gross       = Σ gross
 *   commission  = Σ commission
 *   refunds     = Σ refundedGross          (refunds booked BEFORE the payout)
 *   reversed    = Σ commissionReversed     (platform returns its cut on refunds)
 *   preAdjust   = gross − commission − refunds + reversed
 *   applied     = min(Σ adjustment debts, preAdjust)   (never send a negative transfer)
 *   net         = preAdjust − applied
 *
 * Adjustments are debts from refunds that landed AFTER an earlier payout had already
 * sent the money; they are recovered from future payouts, oldest first.
 */
export function computePayout(entries, adjustments = []) {
  let gross = 0;
  let commission = 0;
  let refunds = 0;
  let reversed = 0;
  for (const e of entries) {
    gross += e.gross;
    commission += e.commission;
    refunds += e.refundedGross;
    reversed += e.commissionReversed;
  }
  const preAdjust = gross - commission - refunds + reversed;
  const debt = adjustments.reduce((s, a) => s + a.remaining, 0);
  const applied = Math.min(debt, Math.max(preAdjust, 0));

  let left = applied;
  const allocations = [];
  for (const a of adjustments) {
    if (left <= 0) break;
    const take = Math.min(a.remaining, left);
    allocations.push({ adjustmentId: a.id, amount: take });
    left -= take;
  }

  return {
    grossAmount: gross,
    commission,
    refunds,
    commissionReversed: reversed,
    adjustments: applied,
    netAmount: preAdjust - applied,
    allocations
  };
}
