import { describe, test, expect, vi, afterEach } from 'vitest';
import mongoose from 'mongoose';
import { buildSearchRegex, buildRatingSummary } from '../src/services/catalogueService.js';
import { checkStock } from '../src/services/reservationService.js';
import { upsertReviewSchema } from '../src/validators/productValidator.js';
import { Product } from '../src/models/Product.js';
import { Review } from '../src/models/Review.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('buildSearchRegex', () => {
  test('returns null for empty or non-string queries', () => {
    expect(buildSearchRegex('')).toBeNull();
    expect(buildSearchRegex('   ')).toBeNull();
    expect(buildSearchRegex(null)).toBeNull();
    expect(buildSearchRegex(undefined)).toBeNull();
  });

  test('escapes regex metacharacters so special queries do not crash', () => {
    const cpp = buildSearchRegex('  C++ (2026) [Pro]  ');
    expect(cpp).toBeInstanceOf(RegExp);
    expect(cpp.test('Learn c++ (2026) [pro] edition')).toBe(true);
    expect(cpp.test('Learn C plus plus')).toBe(false);

    const wildcard = buildSearchRegex('a.b*c?\\');
    expect(wildcard.test('a.b*c?\\')).toBe(true);
    expect(wildcard.test('axbycz')).toBe(false);
  });
});

describe('checkStock', () => {
  test('aggregates duplicate productId lines so combined qty cannot exceed stock', async () => {
    const spy = vi.spyOn(Product, 'findOne').mockResolvedValue(null);

    await expect(
      checkStock([
        { productId: 'prod-1', qty: 3 },
        { productId: 'prod-1', qty: 3 }
      ])
    ).rejects.toMatchObject({ statusCode: 409, code: 'STOCK_UNAVAILABLE' });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toMatchObject({
      _id: 'prod-1',
      status: 'active',
      vendorStatus: 'verified',
      stock: { $gte: 6 }
    });
  });

  test('returns priced lines when combined stock is sufficient', async () => {
    vi.spyOn(Product, 'findOne').mockResolvedValue({
      _id: { toString: () => 'prod-1' },
      title: 'Mechanical Keyboard',
      price: 250000,
      vendorId: { toString: () => 'vend-1' },
      storeName: 'KeyStore'
    });

    const lines = await checkStock([
      { productId: 'prod-1', qty: 2 },
      { productId: 'prod-1', qty: 1 }
    ]);

    expect(lines).toEqual([
      {
        productId: 'prod-1',
        title: 'Mechanical Keyboard',
        unitPrice: 250000,
        vendorId: 'vend-1',
        storeName: 'KeyStore',
        qty: 2,
        lineTotal: 500000
      },
      {
        productId: 'prod-1',
        title: 'Mechanical Keyboard',
        unitPrice: 250000,
        vendorId: 'vend-1',
        storeName: 'KeyStore',
        qty: 1,
        lineTotal: 250000
      }
    ]);
  });
});

describe('product reviews validation and aggregation', () => {
  test('validates rating bounds and minimum review comment length', () => {
    expect(upsertReviewSchema.safeParse({ rating: 6, comment: 'Too high' }).success).toBe(false);
    expect(upsertReviewSchema.safeParse({ rating: 5, comment: 'Hi' }).success).toBe(false);
    const ok = upsertReviewSchema.parse({ rating: 5, title: 'Solid', comment: 'Works cleanly and arrived on time.' });
    expect(ok).toEqual({ rating: 5, title: 'Solid', comment: 'Works cleanly and arrived on time.' });
  });

  test('computes rounded average and star distribution from aggregate buckets', async () => {
    const pid = new mongoose.Types.ObjectId().toString();
    vi.spyOn(Review, 'aggregate').mockResolvedValue([
      { _id: 5, count: 2 },
      { _id: 4, count: 1 }
    ]);

    const summary = await buildRatingSummary(pid);
    expect(summary).toEqual({
      average: 4.7,
      count: 3,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 2 }
    });
  });
});
