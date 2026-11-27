# Project Status & Verification Report

**Project 18 — Multi-Vendor Marketplace with Vendor Payouts & Microservices**
**Scope:** full project (BEE-II milestone + split payments, escrow, payouts, returns/disputes, broker, outbox, containers, CI/CD)
**Last updated:** 27 Nov 2026

This file records what was actually executed and what was not. Nothing below is claimed without a run.

---

## 1. Test evidence

Environment: gateway + 6 services running as local Node processes, **RabbitMQ 3.13 in Docker**, **MongoDB Atlas** (replica set,
so real multi-document transactions were exercised).

### 1.1 Settlement unit tests — `services/payments-service/tests/money.test.js`
**12 / 12 passed.** Commission rounding (half-up, basis points), refund commission reversal with no rounding drift, vendor net,
payout maths, FIFO adjustment recovery, debt larger than payout (net never negative), and a conservation identity.

### 1.2 Saga end-to-end — `tests/saga.test.js` (live stack)
**14 / 14 passed** (one full run, plus earlier groupwise runs while fixing a bug, see §3).

| # | Verifies | Result |
|---|---|:---:|
| S1 | Async happy path: `201 pending_payment` → confirmed; stock reserved only **after** payment; escrow ledger with 10% commission; customer notification | ✅ |
| S2 | Declined card → `payment_failed`, stock untouched, nothing shown to the vendor | ✅ |
| S3 | **Stock race**: two buyers, one unit → exactly one confirmed, loser auto-**refunded**, stock 0 | ✅ |
| S4 | **Replay safety**: `order.created` + `payment.succeeded` re-published 6× with new ids, plus same-id ×3 → stock, ledger, payment unchanged | ✅ |
| S5 | Vendor cancel and customer cancel release stock + refund; double cancel → 409 and no double credit | ✅ |
| S6 | Payout needs `Idempotency-Key`; commission correct; replay returns stored run; re-run with new key pays nothing twice | ✅ |
| S7 | Refund **after** payout → adjustment debt, recovered from the next payout (exact arithmetic asserted) | ✅ |
| S8 | Return rejected → dispute → admin refunds; quantity/ownership/RBAC guards; double-resolve → 409 | ✅ |
| S9 | Vendor earnings + payout history visible only to the vendor | ✅ |
| S10 | Failed transfer is compensated (entries back to releasable) and retried on the next run | ✅ |
| S11 | Commission change applies to new orders only; history untouched; >50% rejected | ✅ |
| S12 | Suspended vendor leaves catalogue and cannot be ordered from; reinstated cleanly | ✅ |
| S13 | **Reconciliation: 5/5 checks pass, books balance** | ✅ |
| S14 | Dashboards compose payment data; admin receives dispute notification; gateway blocks `/internal/*` | ✅ |

### 1.3 Original milestone suite — `tests/e2e.test.js` (T1–T18)
* Full run: **16 / 18 passed first time; T15 and T16 failed** because this test file never loaded `.env` (a pre-existing gap since the move to
  Atlas: it fell back to `127.0.0.1:27017`). Fixed with `tests/setup.js` (vitest `setupFiles`). **T15 and T16 then passed on a
  targeted re-run.** T18 (frontend build) passed in the full run.
* T8 and T14 were adapted to the asynchronous checkout (they now wait for confirmation / stock release); the assertions are unchanged.
* **Not done:** one more clean, uninterrupted `npm test` after the last fix, and a re-run of T18 after the final frontend changes
  (the frontend was separately verified with `tsc --noEmit` and `vite build`, both clean).

### 1.4 Failure drills (real, not simulated in code)
| Drill | Result |
|---|---|
| `node scripts/outage-demo.mjs payments-service` (process killed) | broker held 3 messages, 0 consumers; 3 orders accepted (201) during the outage; after restart all 3 confirmed, each charged once, stock 10 → 7 ✅ |
| Stop RabbitMQ, place an order, start RabbitMQ | order accepted with the broker down (outbox), confirmed ~27 s after it returned ✅ |
| UI check (admin): Run payouts, Reconcile | payout ₹1,199.00 gross, 12.5% commission ₹149.88, net ₹1,049.12; "Books balance" ✅ |
| UI check (customer) | My Orders shows live status, refunds, returns; browser console clean ✅ |

---

## 2. What was built (spec coverage)

| Requirement (docx) | Status |
|---|---|
| Service decomposition: auth, catalogue, orders, **payments, notifications** | ✅ 7 services, database per service |
| Message queue + event-driven design | ✅ RabbitMQ topic exchange, durable queues, retry + DLQ |
| Split payments, escrow holds, commission, payouts | ✅ ledger per sub-order, hold window, scheduled + on-demand runs |
| Saga + compensating actions | ✅ refund on stock failure, release+refund on cancel, payout compensation |
| Idempotency / exactly-once financial effects | ✅ checkout key, payout-run key, business keys, inbox, atomic claims |
| Transactional outbox (`OutboxEvent`) | ✅ shared package; used by every publishing service |
| Returns, refunds, disputes, adjustments against future payouts | ✅ |
| Admin: approvals, commission rules, settlement reports, analytics | ✅ (Recharts chart, reconcile, ledger) |
| Vendor KYC (private upload), dashboard, earnings, shipping/tracking | ✅ |
| `POST /api/payouts/run` (Idempotency-Key) | ✅ |
| Notifications (SendGrid) | ✅ in-app + SendGrid when `SENDGRID_API_KEY` set; otherwise logged |
| Docker, compose with Mongo + RabbitMQ + Nginx, per-service env files | ✅ written — see §3 for what was run |
| Nginx rate limit, TLS profile, correlation id | ✅ config written; TLS certificate **not issued** (no public domain) |
| Centralised logging with correlation id | ✅ pino JSON file + correlation id through HTTP, outbox and broker |
| CI/CD with rollback tag | ✅ workflow + `deploy.sh`/`rollback.sh` written; **never executed on GitHub** |
| Kill a service, queue absorbs outage | ✅ demonstrated (§1.4) |

## 3. Honest gaps and issues found

1. **Docker Compose full stack was not run end to end.** The Dockerfiles/compose were written and the images were being built
   when Docker Desktop's engine became unresponsive (HTTP 500 on its pipe); I did not restart it because it hosts other
   containers on this machine. Individually verified: RabbitMQ in Docker; everything else ran as Node processes. Run
   `docker compose up -d --build` and `node scripts/outage-demo.mjs payments-service --docker` to complete this check.
2. **Stripe adapter is unverified** against a live account (the sandbox `DemoPaymentProvider` is the default and is what the tests use).
   Razorpay Route is not implemented.
3. **TLS / Let's Encrypt** configuration exists but no certificate was issued. **CI/CD** workflow has not run on GitHub.
4. **Stretch goals not built:** Kubernetes, OpenTelemetry/Jaeger, GraphQL federation, contract tests, k6 load tests.
5. `npm run seed` **resets the payments database** (demo financial data) so reconciliation is deterministic.
6. Mongo transactions need a replica set (Atlas or the compose single-node replica set); on a standalone `mongod` the code degrades to
   sequential idempotent writes.

### Bugs found and fixed during verification
* **Duplicate `mongoose` instance** under `packages/shared/node_modules` (lockfile pinned v9 vs services' v8): the outbox relay's queries
  buffered for 10 s and failed. Fixed by pinning one version and removing the stale lock entry.
* **Order status never updated on payment failure / stock failure** (`$set` key overwritten by an object spread). Caught by test S2; fixed
  with a merged update.
* **`T15`/`T16` could not reach the database** (no `.env` in the test process) — fixed via `tests/setup.js`.

## 4. How to reproduce

```bash
docker compose up -d rabbitmq && npm run seed && bash scripts/dev-services.sh start
npm run test:unit
npx vitest run                         # e2e + saga + unit (files run serially)
node scripts/outage-demo.mjs payments-service
```
