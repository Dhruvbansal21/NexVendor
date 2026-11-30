import { describe, test, expect } from 'vitest';
import { commissionFor, commissionReversal, vendorNet, computePayout } from '../src/lib/money.js';

const entry = (over = {}) => ({
  gross: 100000,
  commissionPct: 10,
  commission: 10000,
  refundedGross: 0,
  commissionReversed: 0,
  ...over
});

describe('commissionFor', () => {
  test('integer paise, half-up rounding', () => {
    expect(commissionFor(100000, 10)).toBe(10000);
    expect(commissionFor(999, 10)).toBe(100); // 99.9 -> 100
    expect(commissionFor(995, 10)).toBe(100); // 99.5 -> 100
    expect(commissionFor(994, 10)).toBe(99); // 99.4 -> 99
  });
  test('fractional percentage handled in basis points', () => {
    expect(commissionFor(100000, 12.5)).toBe(12500);
    expect(commissionFor(33333, 7.25)).toBe(Math.round((33333 * 725) / 10000));
  });
  test('rejects floats and negatives', () => {
    expect(() => commissionFor(10.5, 10)).toThrow(TypeError);
    expect(() => commissionFor(-1, 10)).toThrow(TypeError);
  });
  test('rejects invalid commission percentages', () => {
    expect(() => commissionFor(1000, -1)).toThrow(RangeError);
    expect(() => commissionFor(1000, 101)).toThrow(RangeError);
    expect(() => commissionFor(1000, Number.NaN)).toThrow(RangeError);
  });
});

describe('commissionReversal', () => {
  test('partial refund reverses pro-rata commission', () => {
    expect(commissionReversal(entry(), 25000)).toBe(2500);
  });
  test('final refund reverses exactly the outstanding commission (no drift)', () => {
    const e = entry({ gross: 1001, commission: 100, refundedGross: 0 });
    const first = commissionReversal(e, 333); // 33.3 -> 33
    const afterFirst = { ...e, refundedGross: 333, commissionReversed: first };
    const second = commissionReversal(afterFirst, 333);
    const afterSecond = { ...afterFirst, refundedGross: 666, commissionReversed: first + second };
    const last = commissionReversal(afterSecond, 335);
    expect(first + second + last).toBe(100); // total reversed == total commission
  });
  test('refund beyond refundable amount is rejected', () => {
    expect(() => commissionReversal(entry({ refundedGross: 90000, commissionReversed: 9000 }), 20000)).toThrow(RangeError);
  });
});

describe('vendorNet', () => {
  test('gross - commission - (refund - commission returned)', () => {
    expect(vendorNet(entry())).toBe(90000);
    expect(vendorNet(entry({ refundedGross: 20000, commissionReversed: 2000 }))).toBe(72000);
    expect(vendorNet(entry({ refundedGross: 100000, commissionReversed: 10000 }))).toBe(0);
  });
});

describe('computePayout', () => {
  test('simple payout: gross, commission, net', () => {
    const r = computePayout([entry(), entry({ gross: 50000, commission: 5000 })]);
    expect(r).toMatchObject({ grossAmount: 150000, commission: 15000, refunds: 0, adjustments: 0, netAmount: 135000 });
  });

  test('refunds booked before payout reduce gross and give commission back', () => {
    const r = computePayout([entry({ refundedGross: 20000, commissionReversed: 2000 })]);
    expect(r.refunds).toBe(20000);
    expect(r.netAmount).toBe(100000 - 10000 - 20000 + 2000);
  });

  test('adjustments from earlier payouts are recovered FIFO', () => {
    const r = computePayout([entry()], [
      { id: 'a1', remaining: 30000 },
      { id: 'a2', remaining: 40000 }
    ]);
    expect(r.adjustments).toBe(70000);
    expect(r.netAmount).toBe(90000 - 70000);
    expect(r.allocations).toEqual([
      { adjustmentId: 'a1', amount: 30000 },
      { adjustmentId: 'a2', amount: 40000 }
    ]);
  });

  test('debt larger than the payout is capped: net is never negative, remainder carries forward', () => {
    const r = computePayout([entry()], [{ id: 'a1', remaining: 500000 }]);
    expect(r.adjustments).toBe(90000);
    expect(r.netAmount).toBe(0);
    expect(r.allocations).toEqual([{ adjustmentId: 'a1', amount: 90000 }]);
  });

  test('conservation: net + adjustments + commission - reversed + refunds == gross', () => {
    const entries = [
      entry({ gross: 77777, commission: commissionFor(77777, 10), refundedGross: 7777, commissionReversed: 778 }),
      entry({ gross: 12345, commission: commissionFor(12345, 10) })
    ];
    const r = computePayout(entries, [{ id: 'x', remaining: 4000 }]);
    expect(r.netAmount + r.adjustments + r.commission - r.commissionReversed + r.refunds).toBe(r.grossAmount);
  });
});
