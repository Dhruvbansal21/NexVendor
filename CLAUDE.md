# Marketplace (full project: split payments, payouts, microservices)
Monorepo: frontend (React/Vite/TS), services/* (gateway, auth, vendor, catalogue, order, payments, notifications; Express ESM), packages/shared (logger, broker, outbox/inbox).
Spec: docs/BUILD_SPEC.md (BEE-II milestone) + the course docx (Project 18). Architecture: docs/ARCHITECTURE.md.

## Commands
- docker compose up -d rabbitmq   (broker is REQUIRED: services publish/consume events)
- npm run dev:all  -> gateway + 6 services + frontend (concurrently)
- bash scripts/dev-services.sh start|stop|restart [service]  -> background services, logs in ./logs
- docker compose up -d --build  -> whole stack in containers (mongo replica set, rabbitmq, nginx)
- node scripts/outage-demo.mjs payments-service  -> kill a service, prove no orders lost
- npm run seed  -> idempotent seed
- npm test  -> unit (payments money maths) + e2e T1-T18 + saga S1-S14 (needs stack running; files run serially)
- cd frontend && npm run build

## Non-negotiables
- No service reads another service's DB. Cross-service = HTTP with x-internal-key.
- Money = integer paise. Server computes all totals.
- Orders require Idempotency-Key. Compensate (release stock) on failure.
- Public catalogue = active product AND verified vendor.
- Gateway route /api/vendors/me/orders must be declared before /api/vendors/*.
- Never claim a test passed without running it. Record results in docs/STATUS.md.
- Commit after every phase: feat(Pn): summary.
- Services never publish inside a request: write an OutboxEvent in the SAME transaction (emitEvent + runInTransaction). Consumers must be idempotent (business keys + inbox).
- Order checkout is async (pending_payment -> confirmed). Payments/refunds/payouts: integer paise, commission snapshotted per ledger entry, refund after payout = Adjustment.
- Gateway: /api/vendors/me/earnings|payouts|returns|orders must be declared before the generic /api/vendors/me proxy.
- One mongoose instance: never give packages/shared its own node_modules/mongoose (buffering timeouts).
- Heredocs with quotes break in the Bash tool here; write patch scripts to a file and run them.
