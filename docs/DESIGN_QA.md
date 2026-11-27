# Design Q&A (viva preparation)

Answers are tied to code and tests so each claim can be shown live.

## Why split into services here? What did we gain, and what got harder?

**Gained:** failure isolation (payments can be down while browsing and ordering continue — `scripts/outage-demo.mjs`);
independent deployability (own image, env file, database per service); a hard security boundary (KYC files live only in
the vendor service's private volume); independent scaling (catalogue reads vs. payment writes).
**Harder:** no cross-service joins (dashboards are composed in the gateway); no ACID across services (we need a saga,
outbox, idempotency); eventual consistency is visible to users (`pending_payment → confirmed`); more to operate
(broker, 7 healthchecks, correlation ids to debug). We accepted this because the project's point is the distributed-money
problem; a monolith would hide all of it.

## How does a saga work? Show a compensating action.

Each step commits locally and emits an event; failure triggers *compensations* instead of a global rollback.
`order.created → payment.succeeded → stock.reserved`. If stock is gone: catalogue emits `stock.failed`, payments consumes it
and **refunds** (`handleStockFailed` in `paymentService.js`), orders cancels. Live proof: test `S3` — two customers buy the
last unit, exactly one order is confirmed, the other is cancelled and refunded, stock ends at 0. Other compensations: vendor/customer
cancel → stock release + refund (`S5`); failed payout transfer → ledger and debts restored (`S10`).

## What is an idempotency key and where exactly did we need one?

A client-supplied key that makes a repeated request return the first result instead of repeating the effect.
* `POST /api/orders` — unique `{customerId, idempotencyKey}` (T8): double-click ≠ double order.
* `POST /api/payouts/run` — `PayoutRun.key`: a retried admin click can't pay vendors twice (`S6`).
* Inside the system the "key" is a business identifier: provider charge keyed by `orderId`, refunds by `refundKey`,
  transfers by `payoutId`, stock reservation by `orderId`. These matter more than the HTTP header because brokers redeliver.

## What is the transactional outbox and what problem does it solve?

The dual-write problem: "update DB, then publish to the broker" can do one without the other (crash between them).
We insert an `OutboxEvent` in the **same Mongo transaction** as the state change; a relay publishes it with publisher confirms
and marks it published. Crash ⇒ the relay publishes on restart; broker down ⇒ events queue in the DB and drain later
(`packages/shared/messaging.js`; broker-outage drill recovered in ~27 s). Cost: at-least-once delivery, hence idempotent consumers
(inbox + business keys, test `S4`).

## How do we calculate vendor payouts with commission, refunds and adjustments?

See ARCHITECTURE §7 and `services/payments-service/src/lib/money.js` (12 unit tests). In short, per sub-order:
`commission = round(gross × pct)` snapshotted at sale; a refund before payout reduces the entry and hands commission back
pro-rata (the final refund reverses exactly what is left, so rounding can't drift); a refund after payout creates a debt
(`Adjustment`) deducted FIFO from future payouts, never driving a transfer negative.
`net = Σgross − Σcommission − Σrefunds + Σreversed − applied adjustments`. `reconcile` proves conservation of money.
Worked example from test `S7`: ₹1,000 order at 10% → vendor paid ₹900; customer returns it → vendor owes ₹900
(commission ₹100 returned to the customer's refund) → next payout of ₹1,350 net is reduced by ₹900.

## One service is down for ten minutes. What happens to in-flight orders?

Orders keep being accepted (outbox in the order service; durable queue per consumer). Messages for the dead service wait in
its queue; when it restarts it consumes the backlog. Orders sit in `pending_payment` (shown to the customer with a live
status) and then complete. Nothing is lost and nothing is charged twice because capture is idempotent on `orderId`. A *dependency*
being down (e.g. vendor service during capture) makes the handler throw **before** charging, so the broker retries (3 s,
up to 5 times, then dead-letter). Run it: `node scripts/outage-demo.mjs payments-service`.

## Questions we should expect, and honest answers

* *Why reserve stock after payment?* The spec's order; it avoids holding inventory for unpaid carts. Cost: a lost race
  needs a refund. We reduce that with a synchronous non-reserving check at order time.
* *Is it exactly-once?* No broker gives that; we get exactly-once **effects** with at-least-once delivery + idempotency.
* *What if Mongo has no transactions?* The helper degrades to sequential writes; every step is idempotent so replays converge.
* *What isn't done?* Live Stripe/Razorpay verification, Kubernetes, OpenTelemetry, GraphQL federation, contract/k6 tests,
  and the public TLS certificate (config written, certificate not issued).
