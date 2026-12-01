import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { execSync } from 'child_process';
import crypto from 'crypto';
import dotenv from 'dotenv';
import path from 'node:path';
import { getBroker, buildEnvelope } from '@marketplace/shared';

dotenv.config({ path: path.resolve(import.meta.dirname, '../.env') });

/**
 * Phase-2 end-to-end tests: the event-driven order saga, escrow ledger, refunds, returns,
 * disputes and vendor payouts. They run against the LIVE gateway + 6 services + RabbitMQ.
 */
const GATEWAY = 'http://127.0.0.1:4000';
const PASSWORD = process.env.SEED_DEMO_PASSWORD || 'Demo@12345';
const ADDRESS = { fullName: 'Aarav Sharma', street: 'Indiranagar', city: 'Bengaluru', state: 'Karnataka', postalCode: '560038' };
const VENDOR1_ID = '000000000000000000000101';
const VENDOR2_ID = '000000000000000000000102';

const tokens = {};

async function api(p, { token, headers = {}, ...opts } = {}) {
  const res = await fetch(`${GATEWAY}${p}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }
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

async function login(email) {
  const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: PASSWORD }) });
  return r.body.data.token;
}

async function waitFor(fn, { timeout = 25000, interval = 400, label = 'condition' } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function createProduct(token, { price = 100000, stock = 5 } = {}) {
  const r = await api('/api/products', {
    method: 'POST',
    token,
    body: JSON.stringify({
      title: `Saga Test Item ${crypto.randomUUID().slice(0, 8)}`,
      description: 'Created by the saga test-suite',
      price,
      stock,
      category: 'Electronics',
      imageUrl: 'https://example.com/saga.jpg',
      status: 'active'
    })
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data.id || r.body.data._id;
}

const stockOf = async (productId) => (await api(`/api/products/${productId}`)).body.data.stock;

async function placeOrder(token, productId, qty, { paymentMethod, key } = {}) {
  return api('/api/orders', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': key || `saga-${crypto.randomUUID()}` },
    body: JSON.stringify({ items: [{ productId, qty }], shippingAddress: ADDRESS, ...(paymentMethod ? { paymentMethod } : {}) })
  });
}

const getOrder = async (token, id) => (await api(`/api/orders/${id}`, { token })).body.data;

const waitOrder = (token, id, pred, label) =>
  waitFor(async () => {
    const o = await getOrder(token, id);
    return pred(o) ? o : null;
  }, { label });

async function ledgerEntry(orderId, subOrderId) {
  const r = await api('/api/admin/settlements/ledger?limit=200', { token: tokens.admin });
  return r.body.data.find((e) => e.orderId === orderId && (!subOrderId || e.subOrderId === subOrderId));
}

async function confirmedOrder(token, productId, qty) {
  const res = await placeOrder(token, productId, qty);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = res.body.data.id;
  return waitOrder(token, id, (o) => o.status === 'confirmed', 'order confirmation');
}

/** Drive a confirmed order's sub-order through the vendor state machine to delivered. */
async function deliver(vendorToken, order) {
  const sub = order.subOrders[0];
  for (const status of ['confirmed', 'packed', 'shipped', 'delivered']) {
    const r = await api(`/api/orders/${order.id}/status`, {
      method: 'PATCH',
      token: vendorToken,
      body: JSON.stringify({ subOrderId: sub.id, status, ...(status === 'shipped' ? { trackingNumber: 'TRK123', carrier: 'BlueDart' } : {}) })
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  }
  await waitFor(async () => (await ledgerEntry(order.id, sub.id))?.status === 'releasable', { label: 'escrow release (delivered)' });
  return sub;
}

const payoutRun = (vendorId, key = `payout-${crypto.randomUUID()}`) =>
  api('/api/payouts/run', {
    method: 'POST',
    token: tokens.admin,
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify({ until: new Date(Date.now() + 40 * 86_400_000).toISOString(), vendorId })
  });

const summary = async () => (await api('/api/admin/settlements/summary', { token: tokens.admin })).body.data;

beforeAll(async () => {
  execSync('node scripts/seed.js', { stdio: 'pipe' });
  tokens.admin = await login('admin@demo.test');
  tokens.c1 = await login('customer1@demo.test');
  tokens.c2 = await login('customer2@demo.test');
  tokens.v1 = await login('vendor1@demo.test');
  tokens.v2 = await login('vendor2@demo.test');
  const h = await api('/health/all');
  expect(h.status, 'all services must be up: ' + JSON.stringify(h.body)).toBe(200);
}, 120000);

describe('Order saga: order.created -> payment.* -> stock.* -> order confirmed', () => {
  test('S1: happy path — async confirmation, stock reserved AFTER payment, commission ledger created', async () => {
    const pid = await createProduct(tokens.v1, { price: 100000, stock: 5 });
    const res = await placeOrder(tokens.c1, pid, 2);
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('pending_payment'); // returns immediately; the rest is async
    expect(res.body.data.totalAmount).toBe(200000);
    expect(await stockOf(pid)).toBe(5); // nothing reserved yet at HTTP time

    const order = await waitOrder(tokens.c1, res.body.data.id, (o) => o.status === 'confirmed', 'confirmation');
    expect(order.paymentStatus).toBe('paid');
    expect(await stockOf(pid)).toBe(3);

    const pay = await api(`/api/payments/order/${order.id}`, { token: tokens.c1 });
    expect(pay.status).toBe(200);
    expect(pay.body.data.payment).toMatchObject({ status: 'captured', amount: 200000, escrow: 'held' });

    const entry = await ledgerEntry(order.id);
    expect(entry).toMatchObject({ gross: 200000, commissionPct: 10, commission: 20000, status: 'held' });

    const notif = await waitFor(async () => {
      const n = await api('/api/notifications', { token: tokens.c1 });
      return n.body.data.items.find((i) => i.type === 'order.confirmed' && i.data.orderId === order.id);
    }, { label: 'customer notification' });
    expect(notif.title).toMatch(/confirmed/i);
  }, 60000);

  test('S2: declined card — order ends payment_failed, nothing reserved, nothing for the vendor to fulfil', async () => {
    const pid = await createProduct(tokens.v1, { stock: 5 });
    const res = await placeOrder(tokens.c1, pid, 1, { paymentMethod: 'demo_fail' });
    expect(res.status).toBe(201);
    const order = await waitOrder(tokens.c1, res.body.data.id, (o) => o.status === 'payment_failed', 'payment failure');
    expect(order.paymentStatus).toBe('failed');
    expect(order.subOrders[0].status).toBe('cancelled');
    expect(await stockOf(pid)).toBe(5);

    const vendorOrders = await api('/api/vendors/me/orders?limit=100', { token: tokens.v1 });
    expect(vendorOrders.body.data.find((o) => o.orderId === order.id)).toBeUndefined();
  }, 60000);

  test('S3: stock race — two buyers, one unit: loser is auto-refunded (compensating action)', async () => {
    const pid = await createProduct(tokens.v1, { price: 80000, stock: 1 });
    const [a, b] = await Promise.all([placeOrder(tokens.c1, pid, 1), placeOrder(tokens.c2, pid, 1)]);
    // Both pass the non-reserving pre-check...
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);

    const settle = (token, id) => waitOrder(token, id, (o) => ['confirmed', 'cancelled'].includes(o.status), 'terminal state');
    const [oa, ob] = await Promise.all([settle(tokens.c1, a.body.data.id), settle(tokens.c2, b.body.data.id)]);
    const statuses = [oa.status, ob.status].sort();
    expect(statuses).toEqual(['cancelled', 'confirmed']); // exactly one winner
    expect(await stockOf(pid)).toBe(0); // never oversold, never negative

    const [loser, loserToken] = oa.status === 'cancelled' ? [oa, tokens.c1] : [ob, tokens.c2];
    const refunded = await waitOrder(loserToken, loser.id, (o) => o.paymentStatus === 'refunded', 'refund of the losing order');
    expect(refunded.refundedAmount).toBe(80000);
    expect((await ledgerEntry(loser.id)).status).toBe('refunded');
    const pay = await api(`/api/payments/order/${loser.id}`, { token: loserToken });
    expect(pay.body.data.payment.status).toBe('refunded');
  }, 90000);

  test('S4: replayed events are harmless (duplicate order.created + payment.succeeded)', async () => {
    const pid = await createProduct(tokens.v1, { price: 70000, stock: 5 });
    const order = await confirmedOrder(tokens.c1, pid, 1);
    expect(await stockOf(pid)).toBe(4);
    const before = (await api('/api/admin/settlements/ledger?limit=500', { token: tokens.admin })).body.total;

    const broker = getBroker();
    await broker.connect();
    const sub = order.subOrders[0];
    const created = {
      orderId: order.id,
      customerId: order.customerId,
      totalAmount: order.totalAmount,
      currency: 'INR',
      paymentMethod: 'demo_card',
      subOrders: [{ subOrderId: sub.id, vendorId: sub.vendorId, subtotal: sub.subtotal, items: sub.items.map((i) => ({ productId: i.productId, qty: i.qty })) }]
    };
    const succeeded = {
      orderId: order.id,
      customerId: order.customerId,
      paymentId: order.paymentId,
      amount: order.totalAmount,
      lines: [{ subOrderId: sub.id, vendorId: sub.vendorId, productId: sub.items[0].productId, qty: 1 }]
    };
    // New envelope ids (so the inbox cannot save us) — business-level idempotency must.
    for (let i = 0; i < 3; i += 1) {
      await broker.publish(buildEnvelope('order.created', created, { producer: 'test' }));
      await broker.publish(buildEnvelope('payment.succeeded', succeeded, { producer: 'test' }));
    }
    // And the same envelope id three times (inbox path).
    const same = buildEnvelope('payment.succeeded', succeeded, { producer: 'test' });
    for (let i = 0; i < 3; i += 1) await broker.publish(same);

    await sleep(5000);
    expect(await stockOf(pid)).toBe(4); // still decremented exactly once
    const after = (await api('/api/admin/settlements/ledger?limit=500', { token: tokens.admin })).body.total;
    expect(after).toBe(before); // no duplicate ledger rows
    const pay = await api(`/api/payments/order/${order.id}`, { token: tokens.c1 });
    expect(pay.body.data.payment.amount).toBe(70000);
    expect(pay.body.data.refunds).toHaveLength(0);
  }, 90000);

  test('S5: vendor cancel and customer cancel both release stock and refund automatically', async () => {
    const pid = await createProduct(tokens.v1, { price: 60000, stock: 6 });

    const o1 = await confirmedOrder(tokens.c1, pid, 2);
    expect(await stockOf(pid)).toBe(4);
    const c = await api(`/api/orders/${o1.id}/status`, {
      method: 'PATCH',
      token: tokens.v1,
      body: JSON.stringify({ subOrderId: o1.subOrders[0].id, status: 'cancelled' })
    });
    expect(c.status).toBe(200);
    await waitFor(async () => (await stockOf(pid)) === 6, { label: 'stock release (vendor cancel)' });
    const r1 = await waitOrder(tokens.c1, o1.id, (o) => o.paymentStatus === 'refunded', 'refund (vendor cancel)');
    expect(r1.refundedAmount).toBe(120000);

    const o2 = await confirmedOrder(tokens.c2, pid, 1);
    const c2 = await api(`/api/orders/${o2.id}/sub-orders/${o2.subOrders[0].id}/cancel`, { method: 'POST', token: tokens.c2 });
    expect(c2.status, JSON.stringify(c2.body)).toBe(200);
    await waitFor(async () => (await stockOf(pid)) === 6, { label: 'stock release (customer cancel)' });
    await waitOrder(tokens.c2, o2.id, (o) => o.paymentStatus === 'refunded', 'refund (customer cancel)');

    // Cancelling twice must not credit stock twice.
    const again = await api(`/api/orders/${o1.id}/status`, {
      method: 'PATCH',
      token: tokens.v1,
      body: JSON.stringify({ subOrderId: o1.subOrders[0].id, status: 'cancelled' })
    });
    expect(again.status).toBe(409);
    await sleep(1500);
    expect(await stockOf(pid)).toBe(6);
  }, 120000);
});

describe('Multi-vendor checkout: one cart, one payment, one ledger row per vendor', () => {
  test('S0: a cart with items from TWO vendors is paid, split and confirmed (regression: ledger insert needs ordered:true in a transaction)', async () => {
    const p1 = await createProduct(tokens.v1, { price: 40000, stock: 5 });
    const p2 = await createProduct(tokens.v2, { price: 25000, stock: 5 });
    const res = await api('/api/orders', {
      method: 'POST',
      token: tokens.c1,
      headers: { 'Idempotency-Key': `saga-${crypto.randomUUID()}` },
      body: JSON.stringify({
        items: [
          { productId: p1, qty: 2 },
          { productId: p2, qty: 1 }
        ],
        shippingAddress: ADDRESS
      })
    });
    expect(res.status).toBe(201);
    expect(res.body.data.subOrders).toHaveLength(2);
    expect(res.body.data.totalAmount).toBe(105000);

    // Used to hang in pending_payment forever: the payments handler threw on the 2nd ledger row.
    const order = await waitOrder(tokens.c1, res.body.data.id, (o) => o.status === 'confirmed', 'multi-vendor confirmation');
    expect(order.paymentStatus).toBe('paid');
    expect(await stockOf(p1)).toBe(3);
    expect(await stockOf(p2)).toBe(4);

    // One captured payment for the whole basket, one escrow row per vendor, amounts add up.
    const pay = await api(`/api/payments/order/${order.id}`, { token: tokens.c1 });
    expect(pay.body.data.payment).toMatchObject({ status: 'captured', amount: 105000 });
    const rows = (await api('/api/admin/settlements/ledger?limit=200', { token: tokens.admin })).body.data.filter((e) => e.orderId === order.id);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.gross).sort((a, b) => a - b)).toEqual([25000, 80000]);
    expect(rows.reduce((s, r) => s + r.gross, 0)).toBe(order.totalAmount);
    for (const r of rows) expect(r.commission).toBe(Math.round((r.gross * r.commissionPct) / 100));

    // Each vendor sees only their own sub-order.
    for (const [token, vendorId] of [[tokens.v1, VENDOR1_ID], [tokens.v2, VENDOR2_ID]]) {
      const vo = (await api('/api/vendors/me/orders?limit=50', { token })).body.data.filter((o) => o.orderId === order.id);
      expect(vo).toHaveLength(1);
      expect(order.subOrders.find((s) => s.id === vo[0].subOrderId).vendorId).toBe(vendorId);
    }
  }, 90000);

  test('S0b: a declined card fails the whole multi-vendor order cleanly (nothing reserved, all sub-orders cancelled)', async () => {
    const p1 = await createProduct(tokens.v1, { stock: 5 });
    const p2 = await createProduct(tokens.v2, { stock: 5 });
    const res = await api('/api/orders', {
      method: 'POST',
      token: tokens.c1,
      headers: { 'Idempotency-Key': `saga-${crypto.randomUUID()}` },
      body: JSON.stringify({
        items: [
          { productId: p1, qty: 1 },
          { productId: p2, qty: 1 }
        ],
        paymentMethod: 'demo_fail',
        shippingAddress: ADDRESS
      })
    });
    const order = await waitOrder(tokens.c1, res.body.data.id, (o) => o.status === 'payment_failed', 'payment failure');
    expect(order.subOrders.every((s) => s.status === 'cancelled')).toBe(true);
    expect(await stockOf(p1)).toBe(5);
    expect(await stockOf(p2)).toBe(5);
  }, 60000);
});

describe('Vendor payouts, commission, refunds and adjustments', () => {
  let payoutOrder;
  let payoutSub;

  test('S6: payout needs Idempotency-Key; computes commission; replay and re-run never pay twice', async () => {
    const pid = await createProduct(tokens.v1, { price: 100000, stock: 10 });
    payoutOrder = await confirmedOrder(tokens.c1, pid, 1);
    payoutSub = await deliver(tokens.v1, payoutOrder);

    const noKey = await api('/api/payouts/run', { method: 'POST', token: tokens.admin, body: '{}' });
    expect(noKey.status).toBe(400);
    expect(noKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const forbidden = await api('/api/payouts/run', { method: 'POST', token: tokens.v1, headers: { 'Idempotency-Key': 'x' }, body: '{}' });
    expect(forbidden.status).toBe(403);

    const key = `payout-${crypto.randomUUID()}`;
    const run = await payoutRun(VENDOR1_ID, key);
    expect(run.status, JSON.stringify(run.body)).toBe(201);
    const payout = run.body.data.payouts.find((p) => p.entryIds.includes((payoutSub.ledgerId) || '') || p.grossAmount >= 100000);
    expect(payout).toBeDefined();
    expect(payout.status).toBe('paid');
    expect(payout.transferId).toMatch(/^tr_demo_/);
    expect(payout.netAmount).toBe(
      payout.grossAmount - payout.commission - payout.refunds + payout.commissionReversed - payout.adjustments
    );
    expect(payout.commission).toBe(Math.round(payout.grossAmount * 0.1)); // 10% vendor 1
    expect((await ledgerEntry(payoutOrder.id)).status).toBe('paid_out');

    // Same Idempotency-Key → stored result, not a second run.
    const replay = await payoutRun(VENDOR1_ID, key);
    expect(replay.status).toBe(200);
    expect(replay.headers.get('idempotent-replay')).toBe('true');
    expect(replay.body.data.payouts[0].id).toBe(payout.id);

    // New key, nothing left to pay → zero new payouts (entries are claimed atomically).
    const rerun = await payoutRun(VENDOR1_ID);
    expect(rerun.status).toBe(201);
    expect(rerun.body.data.payoutsCreated).toBe(0);
  }, 150000);

  test('S7: refund AFTER payout becomes an adjustment recovered from the next payout', async () => {
    const before = await summary();

    const ret = await api('/api/returns', {
      method: 'POST',
      token: tokens.c1,
      body: JSON.stringify({
        orderId: payoutOrder.id,
        subOrderId: payoutSub.id,
        reason: 'Item stopped working after a week',
        items: [{ productId: payoutSub.items[0].productId, qty: 1 }]
      })
    });
    expect(ret.status, JSON.stringify(ret.body)).toBe(201);
    expect(ret.body.data.amount).toBe(100000); // computed server-side from the order, not the client

    const decided = await api(`/api/vendors/me/returns/${ret.body.data.id}`, {
      method: 'PATCH',
      token: tokens.v1,
      body: JSON.stringify({ decision: 'approve', note: 'Sorry about that' })
    });
    expect(decided.status).toBe(200);

    await waitFor(async () => {
      const mine = await api('/api/returns/mine', { token: tokens.c1 });
      return mine.body.data.find((r) => r.id === ret.body.data.id)?.status === 'refunded';
    }, { label: 'return refunded' });

    const mid = await summary();
    // Vendor share of the refund = 100000 − 10% commission handed back = 90000 owed back by the vendor.
    expect(mid.outstandingAdjustmentsPaise - before.outstandingAdjustmentsPaise).toBe(90000);
    expect(mid.refundedPaise - before.refundedPaise).toBe(100000);

    // A second delivered order → next payout recovers the debt.
    const pid2 = await createProduct(tokens.v1, { price: 150000, stock: 10 });
    const o2 = await confirmedOrder(tokens.c1, pid2, 1);
    await deliver(tokens.v1, o2);

    const run = await payoutRun(VENDOR1_ID);
    expect(run.status).toBe(201);
    const payout = run.body.data.payouts[0];
    const pre = payout.grossAmount - payout.commission - payout.refunds + payout.commissionReversed;
    const expectedApplied = Math.min(mid.outstandingAdjustmentsPaise, pre);
    expect(payout.adjustments).toBe(expectedApplied);
    expect(payout.netAmount).toBe(pre - expectedApplied);

    const after = await summary();
    expect(after.outstandingAdjustmentsPaise).toBe(mid.outstandingAdjustmentsPaise - expectedApplied);
  }, 200000);

  test('S8: return rejected -> customer disputes -> admin resolves for the customer -> refunded', async () => {
    const pid = await createProduct(tokens.v1, { price: 50000, stock: 10 });
    const order = await confirmedOrder(tokens.c2, pid, 2);
    const sub = await deliver(tokens.v1, order);

    // Server rejects quantities the customer never bought.
    const tooMany = await api('/api/returns', {
      method: 'POST',
      token: tokens.c2,
      body: JSON.stringify({ orderId: order.id, subOrderId: sub.id, reason: 'Too many requested', items: [{ productId: sub.items[0].productId, qty: 3 }] })
    });
    expect(tooMany.status).toBe(409);
    expect(tooMany.body.error.code).toBe('RETURN_QTY_EXCEEDED');

    const ret = await api('/api/returns', {
      method: 'POST',
      token: tokens.c2,
      body: JSON.stringify({ orderId: order.id, subOrderId: sub.id, reason: 'Wrong colour delivered', items: [{ productId: sub.items[0].productId, qty: 1 }] })
    });
    expect(ret.status).toBe(201);
    const rid = ret.body.data.id;

    expect((await api(`/api/returns/${rid}/dispute`, { method: 'POST', token: tokens.c2, body: JSON.stringify({ reason: 'not rejected yet' }) })).status).toBe(409);

    const rejected = await api(`/api/vendors/me/returns/${rid}`, { method: 'PATCH', token: tokens.v1, body: JSON.stringify({ decision: 'reject', note: 'Looks used' }) });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.status).toBe('rejected');

    // Another vendor cannot decide on it.
    const hijack = await api(`/api/vendors/me/returns/${rid}`, { method: 'PATCH', token: tokens.v2, body: JSON.stringify({ decision: 'approve' }) });
    expect(hijack.status).toBe(403);

    const disputed = await api(`/api/returns/${rid}/dispute`, { method: 'POST', token: tokens.c2, body: JSON.stringify({ reason: 'The product was unused, photos attached' }) });
    expect(disputed.status).toBe(200);
    expect(disputed.body.data.status).toBe('disputed');

    const open = await api('/api/admin/disputes', { token: tokens.admin });
    expect(open.body.data.find((d) => d.id === rid)).toBeDefined();

    const asCustomer = await api(`/api/admin/disputes/${rid}`, { method: 'PATCH', token: tokens.c2, body: JSON.stringify({ decision: 'refund' }) });
    expect(asCustomer.status).toBe(403);

    const resolved = await api(`/api/admin/disputes/${rid}`, { method: 'PATCH', token: tokens.admin, body: JSON.stringify({ decision: 'refund', note: 'Customer is right' }) });
    expect(resolved.status).toBe(200);
    await waitFor(async () => (await api('/api/returns/mine', { token: tokens.c2 })).body.data.find((r) => r.id === rid)?.status === 'refunded', { label: 'dispute refund' });

    const o = await getOrder(tokens.c2, order.id);
    expect(o.paymentStatus).toBe('partially_refunded');
    expect(o.refundedAmount).toBe(50000);

    // Resolving twice is a conflict, not a second refund.
    const twice = await api(`/api/admin/disputes/${rid}`, { method: 'PATCH', token: tokens.admin, body: JSON.stringify({ decision: 'refund' }) });
    expect(twice.status).toBe(409);
  }, 200000);

  test('S9: vendor earnings + payout history are visible to the vendor only', async () => {
    const e = await api('/api/vendors/me/earnings', { token: tokens.v1 });
    expect(e.status).toBe(200);
    expect(e.body.data.commissionPct).toBe(10);
    expect(e.body.data.recentPayouts.length).toBeGreaterThan(0);
    expect(Number.isInteger(e.body.data.paidOutPaise)).toBe(true);

    const p = await api('/api/vendors/me/payouts', { token: tokens.v1 });
    expect(p.status).toBe(200);
    expect(p.body.data.every((x) => x.vendorId === VENDOR1_ID)).toBe(true);

    expect((await api('/api/vendors/me/earnings', { token: tokens.c1 })).status).toBe(403);
    expect((await api('/api/vendors/me/earnings')).status).toBe(401);
  }, 60000);

  test('S10: failed transfer is compensated — funds return to releasable and the next run retries', async () => {
    // Point vendor 2 at an account that the demo provider rejects.
    const set = await api('/api/vendors/me', { method: 'PATCH', token: tokens.v2, body: JSON.stringify({ payoutAccountId: 'acct_fail' }) });
    expect(set.status, JSON.stringify(set.body)).toBe(200);

    const pid = await createProduct(tokens.v2, { price: 90000, stock: 5 });
    const order = await confirmedOrder(tokens.c1, pid, 1);
    await deliver(tokens.v2, order);

    const failed = await payoutRun(VENDOR2_ID);
    expect(failed.status).toBe(201);
    expect(failed.body.data.payouts.every((p) => p.status === 'failed')).toBe(true);
    expect((await ledgerEntry(order.id)).status).toBe('releasable'); // compensated

    await api('/api/vendors/me', { method: 'PATCH', token: tokens.v2, body: JSON.stringify({ payoutAccountId: 'acct_demo_desithreads' }) });
    const retry = await payoutRun(VENDOR2_ID);
    expect(retry.body.data.payouts.some((p) => p.status === 'paid')).toBe(true);
    expect((await ledgerEntry(order.id)).status).toBe('paid_out');
  }, 200000);
});

describe('Admin console: commission rules, suspension, settlement reports', () => {
  test('S11: commission rule applies to NEW orders only (ledger snapshots the rate at sale time)', async () => {
    const pid = await createProduct(tokens.v2, { price: 100000, stock: 5 });
    const o1 = await confirmedOrder(tokens.c1, pid, 1);
    expect((await ledgerEntry(o1.id)).commissionPct).toBe(12.5);

    const set = await api(`/api/admin/vendors/${VENDOR2_ID}/commission`, { method: 'PATCH', token: tokens.admin, body: JSON.stringify({ commissionPct: 20 }) });
    expect(set.status).toBe(200);
    expect(set.body.data.commissionPct).toBe(20);

    const o2 = await confirmedOrder(tokens.c1, pid, 1);
    expect(await ledgerEntry(o2.id)).toMatchObject({ commissionPct: 20, commission: 20000 });
    expect(await ledgerEntry(o1.id)).toMatchObject({ commissionPct: 12.5, commission: 12500 }); // history untouched

    expect((await api(`/api/admin/vendors/${VENDOR2_ID}/commission`, { method: 'PATCH', token: tokens.admin, body: JSON.stringify({ commissionPct: 80 }) })).status).toBe(400);
    await api(`/api/admin/vendors/${VENDOR2_ID}/commission`, { method: 'PATCH', token: tokens.admin, body: JSON.stringify({ commissionPct: 12.5 }) });
  }, 120000);

  test('S12: suspended vendor disappears from the catalogue and is reinstated cleanly', async () => {
    const pid = await createProduct(tokens.v1, { stock: 3 });
    expect((await api(`/api/products/${pid}`)).status).toBe(200);

    const s = await api(`/api/admin/vendors/${VENDOR1_ID}/suspend`, { method: 'PATCH', token: tokens.admin, body: JSON.stringify({ reason: 'Counterfeit complaints' }) });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body.data.status).toBe('suspended');
    expect((await api(`/api/products/${pid}`)).status).toBe(404);

    const blocked = await placeOrder(tokens.c1, pid, 1);
    expect(blocked.status).toBe(409);

    const r = await api(`/api/admin/vendors/${VENDOR1_ID}/reinstate`, { method: 'PATCH', token: tokens.admin });
    expect(r.status).toBe(200);
    expect((await api(`/api/products/${pid}`)).status).toBe(200);
  }, 60000);

  test('S13: settlement reconciliation proves the books balance', async () => {
    const r = await api('/api/admin/settlements/reconcile', { token: tokens.admin });
    expect(r.status).toBe(200);
    const failing = r.body.data.checks.filter((c) => !c.passed);
    expect(failing, JSON.stringify(failing)).toHaveLength(0);
    expect(r.body.data.balanced).toBe(true);

    const s = await summary();
    expect(s.capturedPaise - s.refundedPaise).toBe(s.netRevenuePaise);
    expect(s.platformCommissionPaise).toBeGreaterThan(0);

    expect((await api('/api/admin/settlements/reconcile', { token: tokens.v1 })).status).toBe(403);

    const a = await api('/api/admin/analytics?days=7', { token: tokens.admin });
    expect(a.status).toBe(200);
    expect(a.body.data.series).toHaveLength(7);
  }, 60000);

  test('S14: dashboards compose payments data; admin notified of disputes; gateway blocks internals', async () => {
    const d = await api('/api/dashboard/admin', { token: tokens.admin });
    expect(d.status).toBe(200);
    expect(d.body.data.summary.platformCommissionPaise).toBeGreaterThan(0);

    const vd = await api('/api/dashboard/vendor', { token: tokens.v1 });
    expect(vd.body.data.earnings).toBeTruthy();

    const n = await api('/api/notifications', { token: tokens.admin });
    expect(n.body.data.items.some((i) => i.type === 'dispute.opened')).toBe(true);

    const internal = await api('/internal/stats');
    expect(internal.status).toBe(403);
  }, 60000);
});

afterAll(async () => {
  await getBroker().close();
});
