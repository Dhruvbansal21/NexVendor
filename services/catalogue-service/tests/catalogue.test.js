import { describe, test, expect, vi, afterEach } from 'vitest';
import { buildSearchRegex } from '../src/services/catalogueService.js';
import { checkStock } from '../src/services/reservationService.js';
import { Product } from '../src/models/Product.js';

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
