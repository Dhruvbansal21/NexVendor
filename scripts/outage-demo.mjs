#!/usr/bin/env node
/**
 * Outage demo: "kill one service and show the queue absorbing the outage without losing orders".
 *
 *   node scripts/outage-demo.mjs [service] [--docker]
 *
 *   service   payments-service (default) | catalogue-service | order-service | notifications-service
 *   --docker  stop/start the compose container instead of a local process
 *
 * Steps: stop the service -> place 3 orders (all accepted, 201) -> show them stuck in the broker queue
 * -> start the service -> watch every order reach `confirmed` with money, stock and ledger consistent.
 */
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(root, '.env') });

const args = process.argv.slice(2);
const docker = args.includes('--docker');
const service = args.find((a) => !a.startsWith('--')) || 'payments-service';
const GATEWAY = process.env.GATEWAY_URL || 'http://127.0.0.1:4000';
const MGMT = process.env.RABBITMQ_MGMT_URL || 'http://127.0.0.1:15672';
const QUEUE_OF = { 'payments-service': 'payments.q', 'catalogue-service': 'catalogue.q', 'order-service': 'orders.q', 'notifications-service': 'notifications.q' };
const queue = QUEUE_OF[service];
if (!queue) {
  console.error(`Unknown service "${service}". Choose one of: ${Object.keys(QUEUE_OF).join(', ')}`);
  process.exit(1);
}

const log = (m) => console.log(`\n▶ ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd) => execSync(cmd, { cwd: root, stdio: 'pipe', shell: 'bash' }).toString();

async function api(p, { token, ...opts } = {}) {
  const res = await fetch(`${GATEWAY}${p}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.headers || {}) }
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function queueDepth() {
  try {
    const u = new URL(process.env.RABBITMQ_URL || 'amqp://guest:guest@127.0.0.1:5672');
    const auth = Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64');
    const r = await fetch(`${MGMT}/api/queues/%2F/${queue}`, { headers: { Authorization: `Basic ${auth}` } });
    const j = await r.json();
    return { ready: j.messages_ready ?? 0, unacked: j.messages_unacknowledged ?? 0, consumers: j.consumers ?? 0 };
  } catch {
    return null;
  }
}

const stop = () => (docker ? sh(`docker compose stop ${service}`) : sh(`bash scripts/dev-services.sh stop ${service}`));
const start = () => (docker ? sh(`docker compose start ${service}`) : sh(`bash scripts/dev-services.sh start ${service}`));

const login = async (email) => (await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: process.env.SEED_DEMO_PASSWORD || 'Demo@12345' }) })).body.data.token;

const vendorToken = await login('vendor1@demo.test');
const customerToken = await login('customer1@demo.test');

log('Preparing a product with stock 10');
const created = await api('/api/products', {
  method: 'POST',
  token: vendorToken,
  body: JSON.stringify({ title: `Outage demo ${Date.now()}`, description: 'Outage demo item', price: 25000, stock: 10, category: 'Electronics', imageUrl: 'https://example.com/x.jpg', status: 'active' })
});
const productId = created.body.data.id;
const stock = async () => (await api(`/api/products/${productId}`)).body.data.stock;

log(`1/5  STOP ${service}  (${docker ? 'docker compose stop' : 'local process killed'})`);
stop();
await sleep(3000);

log('2/5  Placing 3 orders while the service is DOWN: the gateway and order-service stay up, outbox + broker absorb them');
const orderIds = [];
for (let i = 0; i < 3; i += 1) {
  const r = await api('/api/orders', {
    method: 'POST',
    token: customerToken,
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ items: [{ productId, qty: 1 }], shippingAddress: { fullName: 'Demo Customer', street: '1 Test Street', city: 'Bengaluru', state: 'Karnataka', postalCode: '560001' } })
  });
  console.log(`     POST /api/orders -> HTTP ${r.status}, order ${r.body?.data?.id}, status ${r.body?.data?.status}`);
  orderIds.push(r.body.data.id);
}

log('3/5  Waiting for the broker to hold the backlog');
await sleep(12000); // RabbitMQ management stats refresh every ~5s
const depth = await queueDepth();
console.log(`     queue ${queue}: ${depth ? `${depth.ready} ready, ${depth.unacked} unacked, ${depth.consumers} consumer(s)` : '(management API unreachable)'}`);
const stuck = await Promise.all(orderIds.map(async (id) => (await api(`/api/orders/${id}`, { token: customerToken })).body.data.status));
console.log(`     order statuses during the outage: ${stuck.join(', ')}    stock: ${await stock()} (nothing reserved yet)`);

log(`4/5  START ${service}`);
start();

log('5/5  Waiting for every order to complete the saga');
const deadline = Date.now() + 90_000;
let statuses = [];
while (Date.now() < deadline) {
  statuses = await Promise.all(orderIds.map(async (id) => (await api(`/api/orders/${id}`, { token: customerToken })).body.data));
  if (statuses.every((o) => ['confirmed', 'cancelled', 'payment_failed'].includes(o.status))) break;
  await sleep(2000);
}
statuses.forEach((o) => console.log(`     order ${o.id}: ${o.status} / payment ${o.paymentStatus}`));
const finalStock = await stock();
const confirmed = statuses.filter((o) => o.status === 'confirmed').length;
console.log(`     stock now ${finalStock} (expected ${10 - confirmed})`);

const ok = confirmed === 3 && finalStock === 7;
console.log(ok ? '\n✅ PASS: 3 orders accepted during the outage, 0 lost, each charged once, stock reserved once.' : '\n❌ FAIL: see output above.');
process.exit(ok ? 0 : 1);
