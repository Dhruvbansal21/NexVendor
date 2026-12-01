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

/* ------------------------------------------------------------------ */
/* Round 2: services only trust identity that came through the gateway */
/* ------------------------------------------------------------------ */
import jwt from 'jsonwebtoken';
import { gatewayToken } from '@marketplace/shared';

const spoof = { 'x-user-id': '000000000000000000000001', 'x-user-role': 'admin' };

describe('Round 2: identity headers are only trusted from the gateway', () => {
  test('calling order-service directly with fake admin headers is rejected (401)', async () => {
    const res = await fetch('http://127.0.0.1:4004/api/admin/orders?limit=1', { headers: spoof });
    expect(res.status).toBe(401);
  });

  test('same attack on every service port that serves user-scoped routes', async () => {
    const targets = [
      'http://127.0.0.1:4004/api/orders/my-orders',
      'http://127.0.0.1:4005/api/admin/settlements/summary',
      'http://127.0.0.1:4006/api/notifications',
      'http://127.0.0.1:4002/api/vendors/me'
    ];
    for (const url of targets) {
      const res = await fetch(url, { headers: { ...spoof, 'x-user-role': 'customer' } });
      expect([401, 403], url).toContain(res.status);
    }
  });

  test('headers that raw controllers read directly (not via requireRole) are scrubbed too', async () => {
    // GET /api/orders/:id reads x-user-id straight from req.headers; with a spoofed admin id it must see no user.
    const res = await fetch('http://127.0.0.1:4004/api/orders/000000000000000000000301', { headers: spoof });
    expect(res.status).toBe(404); // "not found" — it did NOT treat the caller as admin/owner
  });

  test('the legitimate path still works: a request carrying the gateway token is accepted', async () => {
    const res = await fetch('http://127.0.0.1:4004/api/admin/orders?limit=1', {
      headers: { ...spoof, 'x-gateway-token': gatewayToken() }
    });
    expect(res.status).toBe(200);
  });

  test('a client cannot smuggle identity or the gateway token through the gateway', async () => {
    const c = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'customer1@demo.test', password: PASSWORD }) });
    const res = await api('/api/admin/orders', {
      token: c.body.data.token,
      headers: { ...spoof, 'x-gateway-token': 'whatever', 'x-internal-key': 'whatever' }
    });
    expect(res.status).toBe(403); // still a customer
  });

  test('service-to-service /internal routes stay unreachable through the gateway', async () => {
    expect((await api('/internal/stats')).status).toBe(403);
  });
});

describe('Round 2: JWT forgery', () => {
  test('an unsigned (alg: none) token is rejected', async () => {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const forged = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ id: '000000000000000000000001', email: 'admin@demo.test', role: 'admin' })}.`;
    const res = await api('/api/admin/orders', { token: forged });
    expect(res.status).toBe(401);
  });

  test('a token signed with the old built-in default secret is rejected', async () => {
    const forged = jwt.sign({ id: '000000000000000000000001', email: 'admin@demo.test', role: 'admin' }, 'change-me-dev-only-secret-key-32chars-min');
    const res = await api('/api/admin/orders', { token: forged });
    expect(res.status).toBe(401);
  });
});

/* ------------------------------------------------------------------ */
/* Round 3: CORS allow-list and order size limits                      */
/* ------------------------------------------------------------------ */
const address = { fullName: 'Aarav Sharma', street: 'Indiranagar', city: 'Bengaluru', state: 'Karnataka', postalCode: '560038' };
const placeOrder = (token, items, key = `sec-${Date.now()}-${Math.random().toString(36).slice(2)}`) =>
  api('/api/orders', { method: 'POST', token, headers: { 'Idempotency-Key': key }, body: JSON.stringify({ items, shippingAddress: address }) });

describe('Round 3: CORS allow-list (live gateway)', () => {
  test('a configured dev origin is allowed', async () => {
    const res = await fetch(`${GATEWAY}/health`, { headers: { Origin: 'http://localhost:5173' } });
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  });

  test('an unknown website origin gets no CORS approval', async () => {
    const res = await fetch(`${GATEWAY}/health`, { headers: { Origin: 'https://evil.example' } });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    const pre = await fetch(`${GATEWAY}/api/orders`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' }
    });
    expect(pre.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('Round 3: order size limits (live)', () => {
  let customerToken;
  beforeAll(async () => {
    const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'customer1@demo.test', password: PASSWORD }) });
    customerToken = r.body.data.token;
  });

  test('absurd quantity is a 400 validation error, not a database query', async () => {
    const res = await placeOrder(customerToken, [{ productId: '000000000000000000000201', qty: 999999999 }]);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  test('more than 50 cart lines is rejected', async () => {
    const items = Array.from({ length: 51 }, (_, i) => ({ productId: `00000000000000000${String(i).padStart(7, '0')}`, qty: 1 }));
    const res = await placeOrder(customerToken, items);
    expect(res.status).toBe(400);
  });

  test('Idempotency-Key must be short and use safe characters', async () => {
    const item = [{ productId: '000000000000000000000201', qty: 1 }];
    const long = await placeOrder(customerToken, item, 'k'.repeat(129));
    expect(long.status).toBe(400);
    expect(long.body.error.code).toBe('INVALID_IDEMPOTENCY_KEY');
    const odd = await placeOrder(customerToken, item, 'bad key with spaces & symbols');
    expect(odd.status).toBe(400);
    expect(odd.body.error.code).toBe('INVALID_IDEMPOTENCY_KEY');
  });
});
