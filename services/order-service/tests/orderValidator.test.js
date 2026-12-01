import { describe, test, expect } from 'vitest';
import {
  createOrderSchema,
  createReturnSchema,
  MAX_ORDER_LINES,
  MAX_QTY_PER_LINE
} from '../src/validators/orderValidator.js';

const address = { fullName: 'Aarav Sharma', city: 'Bengaluru', state: 'Karnataka', postalCode: '560038' };
const line = (n = 1, qty = 1) => ({ productId: `00000000000000000000${String(n).padStart(4, '0')}`, qty });
const order = (items, extra = {}) => ({ items, shippingAddress: address, ...extra });

describe('createOrderSchema size limits', () => {
  test('accepts a normal cart and normalises quantity -> qty', () => {
    const r = createOrderSchema.safeParse(order([line(1, 2), { productId: 'abc', quantity: 3 }]));
    expect(r.success).toBe(true);
    expect(r.data.items.map((i) => i.qty)).toEqual([2, 3]);
  });

  test(`accepts exactly ${MAX_ORDER_LINES} lines but rejects ${MAX_ORDER_LINES + 1}`, () => {
    const make = (n) => Array.from({ length: n }, (_, i) => line(i + 1));
    expect(createOrderSchema.safeParse(order(make(MAX_ORDER_LINES))).success).toBe(true);
    const tooMany = createOrderSchema.safeParse(order(make(MAX_ORDER_LINES + 1)));
    expect(tooMany.success).toBe(false);
    expect(tooMany.error.errors[0].message).toMatch(/at most/);
  });

  test(`rejects a quantity above ${MAX_QTY_PER_LINE}, zero, negatives and fractions`, () => {
    expect(createOrderSchema.safeParse(order([line(1, MAX_QTY_PER_LINE)])).success).toBe(true);
    for (const qty of [MAX_QTY_PER_LINE + 1, 999999999, 0, -1, 1.5]) {
      expect(createOrderSchema.safeParse(order([line(1, qty)])).success, String(qty)).toBe(false);
    }
  });

  test('rejects an empty cart and oversize address fields', () => {
    expect(createOrderSchema.safeParse(order([])).success).toBe(false);
    const huge = 'x'.repeat(500);
    expect(createOrderSchema.safeParse(order([line()], { shippingAddress: { ...address, fullName: huge } })).success).toBe(false);
    expect(createOrderSchema.safeParse(order([line()], { shippingAddress: { ...address, postalCode: '1'.repeat(40) } })).success).toBe(false);
  });
});

describe('createReturnSchema size limits', () => {
  const base = { orderId: 'a'.repeat(24), subOrderId: 'b'.repeat(24), reason: 'Item arrived broken' };

  test('rejects too many lines and oversize quantities', () => {
    const lines = (n) => Array.from({ length: n }, (_, i) => ({ productId: `p${i}`, qty: 1 }));
    expect(createReturnSchema.safeParse({ ...base, items: lines(MAX_ORDER_LINES) }).success).toBe(true);
    expect(createReturnSchema.safeParse({ ...base, items: lines(MAX_ORDER_LINES + 1) }).success).toBe(false);
    expect(createReturnSchema.safeParse({ ...base, items: [{ productId: 'p', qty: MAX_QTY_PER_LINE + 1 }] }).success).toBe(false);
  });
});
