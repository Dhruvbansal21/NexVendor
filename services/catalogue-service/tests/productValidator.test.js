import { describe, test, expect } from 'vitest';
import { createProductSchema, updateProductSchema, PRODUCT_CATEGORIES, MAX_PRICE_PAISE, MAX_STOCK } from '../src/validators/productValidator.js';

const valid = {
  title: 'Handloom Cotton Shirt',
  description: 'Breathable pure cotton shirt',
  price: 129900,
  category: 'Fashion & Apparel',
  stock: 12,
  imageUrl: 'https://example.com/shirt.jpg',
  status: 'draft'
};
const parse = (over) => createProductSchema.safeParse({ ...valid, ...over });

describe('createProductSchema', () => {
  test('accepts a normal product and applies defaults', () => {
    const r = createProductSchema.safeParse({ title: 'Mug', description: 'Ceramic mug', price: 5000, category: 'Home & Living', stock: 3 });
    expect(r.success).toBe(true);
    expect(r.data.status).toBe('draft');
    expect(r.data.imageUrl).toMatch(/^https:/);
  });

  test('every offered category is accepted, unknown ones are not', () => {
    for (const category of PRODUCT_CATEGORIES) expect(parse({ category }).success, category).toBe(true);
    expect(parse({ category: 'Zzz' }).success).toBe(false);
  });

  test('price must be a whole number of paise between 1 and the maximum', () => {
    expect(parse({ price: 1 }).success).toBe(true);
    expect(parse({ price: MAX_PRICE_PAISE }).success).toBe(true);
    for (const price of [0, -5, 10.5, MAX_PRICE_PAISE + 1, 1e15]) expect(parse({ price }).success, String(price)).toBe(false);
  });

  test('stock must be a whole number from 0 to the maximum', () => {
    expect(parse({ stock: 0 }).success).toBe(true);
    expect(parse({ stock: MAX_STOCK }).success).toBe(true);
    for (const stock of [-1, 1.5, MAX_STOCK + 1, 99999999999]) expect(parse({ stock }).success, String(stock)).toBe(false);
  });

  test('image URL must be http(s): javascript:, data: and garbage are refused', () => {
    for (const imageUrl of ['javascript:alert(1)', 'data:text/html,<script>', 'not a url', 'ftp://x.com/a.png']) {
      expect(parse({ imageUrl }).success, imageUrl).toBe(false);
    }
    expect(parse({ imageUrl: 'http://example.com/a.png' }).success).toBe(true);
  });

  test('title and description length limits', () => {
    expect(parse({ title: 'x'.repeat(121) }).success).toBe(false);
    expect(parse({ title: 'x' }).success).toBe(false);
    expect(parse({ description: 'y'.repeat(2001) }).success).toBe(false);
    expect(parse({ title: '  Padded Title  ' }).data.title).toBe('Padded Title');
  });
});

describe('updateProductSchema (partial)', () => {
  test('allows a partial update but still validates the fields that are sent', () => {
    expect(updateProductSchema.safeParse({ stock: 5 }).success).toBe(true);
    expect(updateProductSchema.safeParse({}).success).toBe(true);
    expect(updateProductSchema.safeParse({ price: 0 }).success).toBe(false);
    expect(updateProductSchema.safeParse({ category: 'Zzz' }).success).toBe(false);
  });
});
