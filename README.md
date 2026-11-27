# NexVendor — Multi-Vendor Marketplace with Split Payments, Vendor Payouts & Microservices

Independent vendors onboard (KYC), list products and fulfil orders; customers shop across vendors in **one cart and one
payment**; the platform holds the money in escrow, takes a commission and pays vendors out on a schedule. Returns,
refunds and disputes adjust future payouts. Seven services communicate over **RabbitMQ** with a **transactional outbox**,
idempotent consumers and a **saga with compensating actions**.

> Course project 18 ("Multi-Vendor Marketplace with Vendor Payouts & Microservices"). Deep dives:
> [Architecture](docs/ARCHITECTURE.md) · [API reference](docs/API.md) · [Deployment](docs/DEPLOYMENT.md) ·
> [Design Q&A](docs/DESIGN_QA.md) · [Status & test evidence](docs/STATUS.md)

---

## 1. Architecture

```mermaid
flowchart TB
  FE["React 18 SPA"] --> NG["Nginx edge (TLS, rate limit)"] --> GW["API Gateway :4000"]
  GW --> AUTH["Auth :4001"] & VEN["Vendor :4002"] & CAT["Catalogue :4003"] & ORD["Orders :4004"] & PAY["Payments :4005"] & NOT["Notifications :4006"]
  MQ{{"RabbitMQ"}}
  VEN & CAT & ORD & PAY -- "outbox" --> MQ
  MQ -- "idempotent consumers" --> CAT & ORD & PAY & NOT
  DB[("MongoDB: one database per service")]
  AUTH & VEN & CAT & ORD & PAY & NOT --> DB
```

The order saga (details in [ARCHITECTURE §3](docs/ARCHITECTURE.md)):

`POST /api/orders` → **order.created** → payments captures into escrow → **payment.succeeded** → catalogue reserves stock →
**stock.reserved** → order **confirmed**. Card declined → `payment.failed` (nothing to undo). Stock lost in a race →
`stock.failed` → **automatic refund** (compensation). Delivery starts the escrow-release clock; a settlement run pays the
vendor `gross − commission − refunds − adjustments`.

## 2. Services

| Component | Port | Owns | Responsibility |
|---|---|---|---|
| Frontend | 5173 (dev) / nginx 80,443 | — | Storefront, vendor portal (orders, returns, earnings), admin console (vendors, commission, settlements, disputes), Recharts analytics |
| Gateway | 4000 | — | JWT + RBAC, rate limiting, correlation id, composite dashboards, `/health/all` |
| Auth | 4001 | `marketplace_auth` | Users, JWT |
| Vendor | 4002 | `marketplace_vendor` | Onboarding, private KYC, verify/reject/**suspend**, **commission %**, payout account |
| Catalogue | 4003 | `marketplace_catalogue` | Products, non-reserving stock check, **post-payment reservation**, release |
| Orders | 4004 | `marketplace_orders` | Idempotent checkout, sub-orders, state machine, **returns & disputes** |
| **Payments** | 4005 | `marketplace_payments` | Capture, **escrow ledger**, commission, refunds, adjustments, **payouts**, reconciliation |
| **Notifications** | 4006 | `marketplace_notifications` | Event-driven in-app notifications + SendGrid email |
| **RabbitMQ** | 5672 / 15672 | — | Topic exchange, durable queues, retry + dead-letter queues |

## 3. Quick start (local development)

Prerequisites: Node 20/22, Docker (for RabbitMQ), a MongoDB (Atlas works; transactions need a replica set, which Atlas is).

```bash
npm install
cp .env.example .env          # set MONGO_URI_* (or MONGODB_URI), JWT_SECRET, INTERNAL_API_KEY
docker compose up -d rabbitmq # broker (use `docker compose up -d mongo rabbitmq` for a local DB too)
npm run seed                  # idempotent demo data (resets demo payments/ledger)
npm run dev:all               # gateway + 6 services + frontend
```

Open http://localhost:5173. Demo password for every account: `Demo@12345`.

| Role | Email | Notes |
|---|---|---|
| Admin | `admin@demo.test` | vendors, commission, payouts, disputes |
| Vendor | `vendor1@demo.test` | TechNest (verified, 10% commission) |
| Vendor | `vendor2@demo.test` | Desi Threads (verified, 12.5%) |
| Vendor | `vendor3@demo.test` | Green Basket (pending KYC) |
| Customer | `customer1@demo.test`, `customer2@demo.test`, `customer3@demo.test` | |

**Try the money flow in 2 minutes:** as `customer1` buy from two stores at checkout (use *Declined card (demo)* once to see
the safe failure) → as each vendor mark the sub-order *confirmed → packed → shipped → delivered* → as `admin` open
**Settlements & Payouts**, tick *ignore the 7-day hold window*, **Run payouts now**, then **Reconcile books**.

## 4. Run everything in containers

```bash
cp .env.example .env     # set JWT_SECRET, INTERNAL_API_KEY, RABBITMQ_PASSWORD
docker compose up -d --build
# http://localhost  (nginx: SPA + /api)     http://localhost:15672  (RabbitMQ UI)
```

Mongo runs as a single-node replica set (transactions), each service has its own env file in `deploy/env/` and its own
database, and everything has healthchecks. TLS, CI/CD and rollback: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

**Outage demo** ("kill a service, lose no orders"):

```bash
node scripts/outage-demo.mjs payments-service            # local processes
node scripts/outage-demo.mjs payments-service --docker   # compose containers
```

## 5. Tests

```bash
npm test                    # unit + e2e + saga (needs the stack running, see above)
npm run test:unit           # settlement maths only, no services needed
```

| Suite | Count | Covers |
|---|---|---|
| `services/payments-service/tests/money.test.js` | 12 | commission rounding, refund reversal, payout and adjustment maths, conservation |
| `tests/e2e.test.js` (T1–T18) | 18 | RBAC, vendor gating, idempotent checkout, stock, price tampering, sub-orders, state machine, dashboard, seed, KYC privacy, frontend build |
| `tests/saga.test.js` (S1–S14) | 14 | async saga, declined card, stock-race compensating refund, event replay, cancellations, payouts + idempotency, adjustments after refunds, returns & disputes, failed transfer compensation, commission rules, suspension, reconciliation |

Results are recorded in [docs/STATUS.md](docs/STATUS.md).

## 6. Key engineering decisions

* **Money = integer paise** everywhere; commission rounded half-up and snapshotted per sale.
* **Idempotency** at four layers: checkout key, payment per order, refund per business key, payout run key + atomic ledger claim.
* **Transactional outbox + inbox**: no event lost on crash/broker outage, none applied twice.
* **No shared database**: services talk via events and internal HTTP (`x-internal-key`, blocked at the gateway).
* **Honest limits**: the Stripe adapter is implemented but unverified against a live account (sandbox provider is the default);
  Kubernetes, OpenTelemetry, GraphQL federation, contract and k6 load tests (the docx stretch goals) are not built.
