# System Architecture & Design Rationale

This document describes the architecture of NexVendor, a multi-vendor marketplace with split payments, escrow-style
holds, commission, scheduled vendor payouts, returns/disputes and an event-driven order saga over RabbitMQ.

---

## 1. System Topology & Request Routing (Figure 1)

```mermaid
flowchart TB
  FE["React 18 + TS + Tailwind SPA"]
  NG["Nginx edge<br/>TLS (Let's Encrypt), rate limit, correlation id"]
  GW["API Gateway :4000<br/>JWT + RBAC, header propagation, dashboards"]

  subgraph Services
    AUTH["Auth :4001"]
    VEN["Vendor :4002<br/>KYC, commission, suspension"]
    CAT["Catalogue :4003<br/>products, stock, reservations"]
    ORD["Orders :4004<br/>sub-orders, returns, disputes"]
    PAY["Payments :4005<br/>capture, escrow ledger, refunds, payouts"]
    NOT["Notifications :4006<br/>in-app + SendGrid"]
  end

  MQ{{"RabbitMQ<br/>topic exchange + retry/DLQ"}}
  DB[("MongoDB — ONE DATABASE PER SERVICE<br/>auth · vendor · catalogue · orders · payments · notifications")]

  FE --> NG --> GW
  GW --> AUTH & VEN & CAT & ORD & PAY & NOT
  AUTH & VEN & CAT & ORD & PAY & NOT --> DB
  VEN & CAT & ORD & PAY -- "outbox → publish" --> MQ
  MQ -- "consume (inbox, idempotent)" --> CAT & ORD & PAY & NOT
  ORD -. "internal HTTP + x-internal-key (stock check, vendor lookup)" .-> CAT
  PAY -. "internal HTTP (commission %)" .-> VEN
```

Synchronous HTTP between services is limited to *queries that need an immediate answer* (price/stock check, vendor
lookup). Everything that changes another service's state travels as an event.

---

## 2. Service Domain Boundaries & Data Ownership (Figure 2)

| Service | Owns (own database) | Publishes | Consumes |
|---|---|---|---|
| auth | `users` | — | — |
| vendor | `vendors` (+KYC files on a private volume), `outboxevents` | `vendor.status_changed` | — |
| catalogue | `products`, `reservations`, inbox/outbox | `stock.reserved`, `stock.failed` | `payment.succeeded`, `suborder.cancelled` |
| orders | `orders`, `returnrequests`, inbox/outbox | `order.created`, `order.confirmed`, `order.cancelled`, `suborder.*`, `return.*`, `refund.requested`, `dispute.*` | `payment.*`, `stock.*`, `payment.refunded`, `refund.completed` |
| payments | `payments`, `ledgerentries`, `refunds`, `adjustments`, `payouts`, `payoutruns`, inbox/outbox | `payment.succeeded/failed`, `payment.refunded`, `refund.completed`, `payout.*` | `order.created`, `stock.failed`, `suborder.cancelled`, `suborder.delivered`, `refund.requested` |
| notifications | `notifications`, inbox | — | everything (`#`) |

No service reads another service's database; cross-service data is either an event payload or an internal HTTP call.

---

## 3. Event-Driven Order Saga (Figure 3)

Checkout is **asynchronous**. `POST /api/orders` validates, prices and stores the order, then returns `201` with
`status: pending_payment`. Everything after that is events over RabbitMQ:

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer
  participant GW as Gateway
  participant ORD as Order Service
  participant CAT as Catalogue Service
  participant PAY as Payments Service
  participant MQ as RabbitMQ
  participant N as Notifications

  C->>GW: POST /api/orders (Idempotency-Key)
  GW->>ORD: forward (JWT verified, x-user-id injected)
  ORD->>CAT: POST /internal/stock/check (non-reserving, returns trusted prices)
  CAT-->>ORD: lines + prices   (409 STOCK_UNAVAILABLE if short)
  ORD->>ORD: ONE TRANSACTION: insert Order(pending_payment) + OutboxEvent(order.created)
  ORD-->>C: 201 pending_payment
  ORD-)MQ: relay publishes order.created (publisher confirm)
  MQ-)PAY: order.created
  PAY->>PAY: capture (idempotent on orderId) + escrow ledger + commission snapshot
  alt card declined
    PAY-)MQ: payment.failed
    MQ-)ORD: order → payment_failed, sub-orders cancelled (nothing to compensate)
  else captured
    PAY-)MQ: payment.succeeded
    MQ-)CAT: reserve ALL lines atomically (one transaction)
    alt stock reserved
      CAT-)MQ: stock.reserved
      MQ-)ORD: order → confirmed
      ORD-)MQ: order.confirmed → Notifications → customer + each vendor
    else stock gone (race lost)
      CAT-)MQ: stock.failed
      MQ-)PAY: COMPENSATE: full refund, ledger rows → refunded
      MQ-)ORD: order → cancelled
    end
  end
```

**Why stock is reserved after payment (and still checked before).** The pre-check gives the customer an instant 409
for obvious shortages. The authoritative reservation happens after payment because that is the order the spec
prescribes; the price of that choice is that two buyers can both pass the pre-check for the last unit. The
losing order is refunded automatically (test `S3`). The alternative (reserve first, release on payment failure)
holds stock for unpaid carts; we preferred never to hold inventory against an unpaid order.

### 3.1 Event catalogue

| Event | Producer | Consumers | Effect |
|---|---|---|---|
| `order.created` | order | payments, notifications | capture payment |
| `payment.succeeded` / `payment.failed` | payments | catalogue, orders, notifications | reserve stock / fail order |
| `stock.reserved` / `stock.failed` | catalogue | orders, payments (`failed`) | confirm / refund + cancel |
| `order.confirmed` / `order.cancelled` | orders | notifications | emails + in-app |
| `suborder.status_changed` | orders | notifications | tracking updates |
| `suborder.cancelled` | orders | catalogue, payments | release stock, refund |
| `suborder.delivered` | orders | payments | start escrow-release clock |
| `return.requested` / `return.decided` | orders | notifications | vendor / customer alerts |
| `refund.requested` | orders | payments | partial refund (return or dispute) |
| `payment.refunded` / `refund.completed` | payments | orders, notifications | money picture, close return |
| `dispute.opened` / `dispute.resolved` | orders | notifications | admin / parties |
| `payout.completed` / `payout.failed` | payments | notifications | vendor alert |
| `vendor.status_changed` | vendor | notifications | store approved / rejected / suspended |

### 3.2 Reliability machinery (shared package)

```mermaid
flowchart LR
  subgraph Service
    H[request / event handler] -->|same DB transaction| S[(state)]
    H -->|same DB transaction| O[(OutboxEvent)]
    R[outbox relay<br/>poll 1s, claim row, backoff] --> O
  end
  R -->|publisher confirm| X{{marketplace.events<br/>topic exchange}}
  X --> Q[(durable queue)]
  Q -->|at-least-once| C[consumer]
  C -->|inbox: unique eventId| I[(ProcessedEvent)]
  C -->|fail| RT[(queue.retry<br/>TTL 3s)] --> Q
  RT -.after 5 tries.-> D[(queue.dlq)]
```

* **Transactional outbox** (`OutboxEvent {eventId, type, payload, publishedAt, attempts, nextAttemptAt}`): a service
  never publishes inside a request. It writes the event in the same MongoDB transaction as its state change; a relay
  publishes with publisher confirms. Crash after commit ⇒ relay publishes on restart. Broker down ⇒ rows accumulate
  and drain (proved by `scripts/outage-demo.mjs` and a manual RabbitMQ stop). A `dedupeKey` unique index makes emitting
  the same logical event twice a no-op.
* **Idempotent consumers**: delivery is at-least-once, so *effects* are made exactly-once by (a) an inbox
  (`ProcessedEvent.eventId` unique), and (b) business-level keys that hold even when the envelope id differs:
  `Payment.orderId` unique, `Reservation.orderId` unique, `Refund.refundKey` unique, per-line `released` flags.
  Test `S4` replays `order.created` and `payment.succeeded` six times with fresh envelope ids and checks that stock,
  ledger and payment are unchanged.
* **Retry / dead letter**: handler failure re-queues via `<queue>.retry` (3 s TTL, dead-letters back); after 5 failures
  the message parks in `<queue>.dlq` for inspection.
* **Transactions** need a replica set (Atlas, or the single-node replica set in `docker-compose.yml`). On a
  standalone `mongod` the helper degrades to sequential writes; every step is still idempotent.

---

## 4. Vendor Onboarding & KYC Verification Workflow (Figure 4)

```mermaid
sequenceDiagram
  autonumber
  actor V as Vendor
  actor A as Admin
  participant FE as Frontend Portal
  participant GW as Gateway
  participant VEN as Vendor Service
  participant CAT as Catalogue Service

  V->>FE: Fill onboarding form & upload KYC file
  FE->>GW: POST /api/vendors/onboard (multipart/form-data)
  GW->>VEN: Proxy onboarding request
  VEN->>VEN: Store file in private_uploads (non-public), set status = pending
  VEN-->>FE: 201 Vendor Profile Created (Pending)
  Note over V,CAT: Vendor can draft products, but publishing active products is blocked (403)

  A->>FE: Review Pending Applications in Admin Portal
  FE->>GW: PATCH /api/admin/vendors/:id/verify
  GW->>VEN: Proxy verification request
  VEN->>VEN: Set vendor status = verified, record verifiedAt
  VEN->>CAT: POST /internal/vendors/:id/status-changed (Push Event)
  CAT->>CAT: Update vendorStatus = verified on all vendor products
  VEN-->>FE: 200 Vendor Verified
  Note over V,CAT: Vendor can now publish active products; catalogue search shows items immediately
```

---

## 5. State Transition Machines (Figure 5)

### 5.1 Vendor Status Lifecycle
```mermaid
stateDiagram-v2
  direction LR
  [*] --> pending: Onboard Form Submitted
  pending --> verified: Admin Approves
  pending --> rejected: Admin Rejects (Reason logged)
  rejected --> pending: Vendor Re-applies
  verified --> [*]
```

### 5.2 Sub-Order Fulfillment Lifecycle
```mermaid
stateDiagram-v2
  direction LR
  [*] --> pending: Checkout Complete
  pending --> confirmed: Vendor Confirms
  pending --> cancelled: Vendor or Customer Cancels
  confirmed --> packed: Vendor Packs
  confirmed --> cancelled: Vendor Cancels
  packed --> shipped: Vendor Ships
  shipped --> delivered: Vendor Delivers
  delivered --> [*]
  cancelled --> [*]: Releases stock back to Catalogue
```

---

## 6. Architectural Decisions & Engineering Trade-Offs

### 6.1 Why Split into Microservices?
- **Domain Independence**: Auth, Vendor KYC, Product Catalog, and Order Processing change at completely different cadences.
- **Security Boundaries**: Vendor KYC files must never be publicly accessible or colocated with public product images. By isolating Vendor Service into its own process, file upload directories are sealed and served only through strict authorization streaming endpoints.
- **Independent Failure Domains**: A spike in catalogue search queries or high browsing traffic does not prevent order processing or authentication.

### 6.2 Why Separate Databases per Service?
The design strictly adheres to the **Database-per-Service** pattern (`marketplace_auth`, `marketplace_vendor`, `marketplace_catalogue`, `marketplace_orders`). No service is permitted to perform cross-database queries or import Mongoose models belonging to another domain.
- *Advantage*: Prevents tight coupling and hidden relational schemas that undermine scalability.
- *Trade-off*: Joins are not possible at the database level. Aggregations (such as Admin Dashboards or Multi-Vendor Orders) must be composed via API Gateway or internal HTTP orchestration.

### 6.3 Distributed Transactions vs Saga Pattern
Across services two-phase commit is brittle and blocking. We use an **orchestrated-by-events saga** (see section 3) with
**compensating actions**: a lost stock race triggers a refund (`stock.failed` → payments), a vendor/customer cancellation
releases stock *and* refunds (`suborder.cancelled` → catalogue + payments), a failed payout transfer restores the ledger.
Consistency is *eventual*: between `order.created` and `order.confirmed` the order is visibly `pending_payment` /
`processing`, and the UI polls until it settles.

### 6.4 Monetary Representation (Integer Paise)
- Floating-point representations (`19.99`) cause catastrophic precision drift due to IEEE 754 binary arithmetic errors.
- All monetary values are strictly represented and calculated as integer paise (`INR 100.00` = `10000` paise).
- Monetary totals are computed exclusively server-side from catalogue database snapshots; any price sent by the client is discarded.

### 6.5 Idempotency via Compound Unique Indexes
- Network retries and impatient user double-clicks can easily generate duplicate charges or orders.
- Order Service enforces a compound unique index `{ customerId: 1, idempotencyKey: 1 }`.
- When an order request arrives with an existing key, the service detects the record and returns the existing order with the `Idempotent-Replay: true` header without re-decrementing stock.


---

## 7. Settlement Accounting (payments-service)

All amounts are integer paise. One **ledger entry per sub-order** is created in the same transaction that records the
captured payment, with the vendor's commission rate *snapshotted at sale time* (changing a vendor's % later never
rewrites history, test `S11`).

```mermaid
stateDiagram-v2
  [*] --> held: payment captured (escrow)
  held --> releasable: suborder.delivered (+ PAYOUT_HOLD_DAYS)
  releasable --> payout_pending: payout run CLAIMS entry (atomic updateMany)
  payout_pending --> paid_out: transfer succeeded
  payout_pending --> releasable: transfer failed (compensation)
  held --> refunded: full refund before payout
  releasable --> refunded: full refund before payout
```

Formulas (`src/lib/money.js`, 12 unit tests):

```
commission      = round_half_up(gross × pct)                       (basis points, integer)
reversal(R)     = commission still outstanding            if R exhausts the entry
                = round_half_up(R × pct)                  otherwise      → totals can never drift
vendorNet       = gross − commission − (refunded − reversed)
payout.pre      = Σ gross − Σ commission − Σ refunds + Σ reversed
payout.applied  = min(Σ open adjustment debts, pre)       (never send a negative transfer)
payout.net      = pre − applied
```

* **Refund before payout** → ledger entry reduced; commission handed back pro-rata.
* **Refund after payout** → the money has gone, so an `Adjustment` debt (vendor's share of the refund) is created and
  recovered FIFO from the *next* payouts (test `S7`). A debt larger than the next payout carries forward.
* **Exactly-once payouts**: (1) `POST /api/payouts/run` requires an `Idempotency-Key` (stored in `PayoutRun`);
  (2) entries are claimed with a single `updateMany` stamped with the payout id, so two overlapping runs cannot claim
  the same entry; (3) the provider transfer is keyed by payout id; (4) a crash between claim and transfer is repaired by
  `recoverStuckPayouts`. A failed transfer restores the entries and the adjustment debt (test `S10`).
* **Reconciliation** (`GET /api/admin/settlements/reconcile`) asserts: payment = Σ ledger gross; payment refunded =
  Σ refund rows; captured − refunded = commission + vendor net; vendor net = paid out + unpaid ledger − open debts;
  no negative or fractional money. It is part of the test suite (`S13`).
* **Provider port**: `DemoPaymentProvider` (deterministic sandbox) and a Stripe Connect adapter
  (PaymentIntent + Transfer, fetch-based). *The Stripe adapter is written against Stripe's public docs but has not been
  run against a live account.*

## 8. Returns, Refunds and Disputes

```mermaid
stateDiagram-v2
  [*] --> requested: customer (delivered, inside RETURN_WINDOW_DAYS, qty ≤ bought)
  requested --> approved: vendor approves → refund.requested
  requested --> rejected: vendor rejects
  rejected --> disputed: customer escalates
  disputed --> resolved_refund: admin sides with customer → refund.requested
  disputed --> resolved_rejected: admin sides with vendor
  approved --> refunded: refund.completed
  resolved_refund --> refunded: refund.completed
```

The refund amount is always computed server-side from the order's prices. Every transition is a conditional update
(`findOneAndUpdate` on the expected status), so double-clicks and replays cannot refund twice.

## 9. Failure Behaviour

| Failure | What happens | Evidence |
|---|---|---|
| Payments (or catalogue / orders / notifications) service down | Orders are still accepted; events wait in that service's durable queue; on restart they are consumed, nothing lost, nothing charged twice | `scripts/outage-demo.mjs` |
| RabbitMQ down | Orders accepted; outbox rows accumulate; relay + consumers reconnect and drain | manual drill, ~27 s to recover |
| Vendor service down during payment | Capture handler throws before charging → message retried | by design (`handleOrderCreated`) |
| Duplicate / replayed events | No-ops via inbox + business keys | `S4` |
| Provider transfer fails | Payout marked failed, ledger + debts restored, retried next run | `S10` |
| Last unit sold twice | Loser refunded automatically, order cancelled | `S3` |
