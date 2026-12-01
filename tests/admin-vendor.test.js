import { describe, test, expect, beforeAll, afterAll } from 'vitest';

/**
 * Regression tests for bugs found in the Admin and Vendor sections (live stack).
 */
const GATEWAY = 'http://127.0.0.1:4000';
const PASSWORD = process.env.SEED_DEMO_PASSWORD || 'Demo@12345';
const VENDOR2 = '000000000000000000000102';

async function api(path, { token, ...opts } = {}) {
  const res = await fetch(`${GATEWAY}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.headers || {}) }
  });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body };
}
const login = async (email) => (await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: PASSWORD }) })).body.data.token;

let admin;
let v1;
let v2;
let customer;
const productBody = (over = {}) => ({
  title: `Regression item ${Date.now()}`,
  description: 'created by the admin/vendor regression tests',
  price: 25000,
  category: 'Electronics',
  stock: 3,
  imageUrl: 'https://example.com/r.jpg',
  status: 'active',
  ...over
});
const createdIds = [];
const suspend = () =>
  api(`/api/admin/vendors/${VENDOR2}/suspend`, { method: 'PATCH', token: admin, body: JSON.stringify({ reason: 'regression test suspension' }) });
const reinstate = () => api(`/api/admin/vendors/${VENDOR2}/reinstate`, { method: 'PATCH', token: admin });

beforeAll(async () => {
  [admin, v1, v2, customer] = await Promise.all([
    login('admin@demo.test'),
    login('vendor1@demo.test'),
    login('vendor2@demo.test'),
    login('customer1@demo.test')
  ]);
});

afterAll(async () => {
  for (const id of createdIds) await api(`/api/catalogue/products/${id}`, { method: 'DELETE', token: v1 });
  await reinstate(); // in case a test failed midway
});

describe('Vendor dashboard: product count is THIS vendor only', () => {
  test('dashboard totalProducts equals the vendor own product list, and rises by one after adding', async () => {
    const before = (await api('/api/dashboard/vendor', { token: v1 })).body.data;
    const mine = (await api('/api/catalogue/my-products?limit=1', { token: v1 })).body;
    expect(before.totalProducts).toBe(mine.total);
    expect(before.productStats.total).toBe(mine.total);

    const created = await api('/api/catalogue/products', { method: 'POST', token: v1, body: JSON.stringify(productBody()) });
    expect(created.status).toBe(201);
    createdIds.push(created.body.data.id);

    const after = (await api('/api/dashboard/vendor', { token: v1 })).body.data;
    expect(after.totalProducts).toBe(before.totalProducts + 1);
    expect(after.productStats.active).toBe(before.productStats.active + 1);
  });

  test('a different vendor sees their own count, not a platform-wide number', async () => {
    const d1 = (await api('/api/dashboard/vendor', { token: v1 })).body.data;
    const d2 = (await api('/api/dashboard/vendor', { token: v2 })).body.data;
    const mine2 = (await api('/api/catalogue/my-products?limit=1', { token: v2 })).body;
    expect(d2.totalProducts).toBe(mine2.total);
    expect(d1.totalProducts).not.toBe(d2.totalProducts);
  });

  test('a newly added product is immediately first in the vendor own list (newest first)', async () => {
    const created = await api('/api/catalogue/products', { method: 'POST', token: v1, body: JSON.stringify(productBody({ status: 'draft' })) });
    createdIds.push(created.body.data.id);
    const list = (await api('/api/catalogue/my-products?page=1&limit=10', { token: v1 })).body.data;
    expect(list[0].id).toBe(created.body.data.id);
  });
});

describe('Product validation', () => {
  test.each([
    ['price 0', { price: 0 }],
    ['absurd price', { price: 1e15 }],
    ['absurd stock', { stock: 99999999999 }],
    ['javascript: image URL', { imageUrl: 'javascript:alert(1)' }],
    ['500-character title', { title: 'x'.repeat(500) }],
    ['unknown category', { category: 'Zzz' }]
  ])('creating a product with %s is rejected with 400', async (_name, over) => {
    const r = await api('/api/catalogue/products', { method: 'POST', token: v1, body: JSON.stringify(productBody(over)) });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });

  test('editing is validated the same way', async () => {
    const created = await api('/api/catalogue/products', { method: 'POST', token: v1, body: JSON.stringify(productBody()) });
    createdIds.push(created.body.data.id);
    const bad = await api(`/api/catalogue/products/${created.body.data.id}`, { method: 'PATCH', token: v1, body: JSON.stringify({ price: 0 }) });
    expect(bad.status).toBe(400);
  });
});

describe('Admin: vendor list', () => {
  test('All Vendors (no status filter) includes non-verified vendors for an admin', async () => {
    expect((await suspend()).status).toBe(200);

    const all = await api('/api/vendors?limit=50', { token: admin });
    expect(all.status).toBe(200);
    expect(all.body.data.some((v) => v.id === VENDOR2 && v.status === 'suspended')).toBe(true);

    const suspendedOnly = await api('/api/vendors?status=suspended', { token: admin });
    expect(suspendedOnly.body.data.some((v) => v.id === VENDOR2)).toBe(true);

    await reinstate();
  });

  test('anonymous visitors and customers still get ONLY the public verified list', async () => {
    await suspend();
    const anon = await api('/api/vendors?limit=50');
    expect(anon.body.data.every((v) => v.status === 'verified')).toBe(true);
    expect(anon.body.data.some((v) => v.id === VENDOR2)).toBe(false);

    const cust = await api('/api/vendors?limit=50', { token: customer });
    expect(cust.body.data.every((v) => v.status === 'verified')).toBe(true);
    await reinstate();
  });

  test('a customer cannot filter by status (admin only)', async () => {
    const r = await api('/api/vendors?status=pending', { token: customer });
    expect(r.status).toBe(403);
  });
});

describe('Admin dashboard: live service health', () => {
  test('GET /api/dashboard/health is admin-only and reports each service', async () => {
    expect((await api('/api/dashboard/health')).status).toBe(401);
    expect((await api('/api/dashboard/health', { token: v1 })).status).toBe(403);
    const r = await api('/api/dashboard/health', { token: admin });
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.data.services).sort()).toEqual(['auth', 'catalogue', 'notifications', 'orders', 'payments', 'vendor']);
    expect(r.body.data.healthyCount).toBe(r.body.data.totalCount);
  });
});
