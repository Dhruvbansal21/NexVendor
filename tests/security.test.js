import { describe, test, expect, beforeAll } from 'vitest';

/**
 * Security regression tests against the LIVE gateway + services.
 * (Each round of hardening adds its checks here.)
 */
const GATEWAY = 'http://127.0.0.1:4000';
const PASSWORD = process.env.SEED_DEMO_PASSWORD || 'Demo@12345';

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
  return { status: res.status, headers: res.headers, body };
}

let adminToken;

beforeAll(async () => {
  const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'admin@demo.test', password: PASSWORD }) });
  adminToken = r.body.data.token;
});

describe('Round 1: NoSQL operator injection through query strings', () => {
  test('?status[$ne]=x is rejected with 400 INVALID_QUERY on admin order list', async () => {
    const res = await api('/api/admin/orders?status[$ne]=delivered', { token: adminToken });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_QUERY');
  });

  test('operator injection is also blocked on public and vendor endpoints', async () => {
    const pub = await api('/api/products?category[$ne]=zzz');
    expect(pub.status).toBe(400);
    const vendors = await api('/api/vendors?status[$ne]=verified', { token: adminToken });
    expect(vendors.status).toBe(400);
  });

  test('repeated params (?status=a&status=b) are rejected too', async () => {
    const res = await api('/api/admin/orders?status=pending&status=delivered', { token: adminToken });
    expect(res.status).toBe(400);
  });

  test('normal filtering still works', async () => {
    const res = await api('/api/admin/orders?status=delivered&limit=2', { token: adminToken });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  });
});
