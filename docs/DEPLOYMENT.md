# Deployment

## Topology

```
Internet ──► nginx (80/443, TLS, rate limit, X-Correlation-Id) ──► gateway ──► 6 services ──► mongo (replica set) + rabbitmq
```

Everything is in `docker-compose.yml`: `mongo`, `rabbitmq`, `auth-service`, `vendor-service`, `catalogue-service`,
`order-service`, `payments-service`, `notifications-service`, `gateway`, `nginx` (and a `certbot` profile).
Each service is built from the same recipe (`Dockerfile.service --build-arg SERVICE=<name>`) but is an **independent image**
with **its own env file** (`deploy/env/<service>.env`) and **its own database** (`marketplace_<service>`).

## First deploy on a VPS / EC2

```bash
git clone <repo> /opt/nexvendor && cd /opt/nexvendor
cat > .env <<'EOF'
JWT_SECRET=<32+ random chars>
INTERNAL_API_KEY=<random>
RABBITMQ_PASSWORD=<random>
DOMAIN=shop.example.com
# optional: STRIPE_SECRET_KEY, SENDGRID_API_KEY
EOF
docker compose up -d --build
docker compose exec -T gateway node -e "fetch('http://127.0.0.1:4000/health/all').then(r=>r.text()).then(console.log)"
```

Seed demo data once (run from your laptop against the VPS, or inside any service image):
`MONGO_URI_*=... npm run seed`.

## TLS with Let's Encrypt

1. Point `DOMAIN` at the server. Start with the HTTP profile (default `NGINX_CONF=./nginx/default.conf`); it already serves
   `/.well-known/acme-challenge/`.
2. Issue the certificate:
   ```bash
   docker compose --profile tls run --rm --entrypoint certbot certbot certonly --webroot -w /var/www/certbot \
     -d $DOMAIN --email you@example.com --agree-tos --no-eff-email
   ```
3. Switch nginx to the TLS profile (HSTS, HTTP→HTTPS redirect, HTTP/2) and start the renewal sidecar:
   ```bash
   echo 'NGINX_CONF=./nginx/default.tls.conf' >> .env
   docker compose up -d nginx
   docker compose --profile tls up -d certbot
   ```

> TLS was configured but **not issued here** (no public domain in the dev environment). The HTTP profile and the full
> compose stack were exercised locally; see `docs/STATUS.md`.

## CI/CD (`.github/workflows/ci.yml`)

1. **unit** – settlement maths + frontend type-check/build.
2. **e2e** – `docker compose up --build --wait`, then the full Vitest suite (T1–T18, S1–S14) against the containers, then the
   **outage drill** (`scripts/outage-demo.mjs --docker`).
3. **publish** (main/tags) – builds and pushes every image to GHCR tagged with the git SHA and `latest`.
4. **deploy** (main) – SSH to the VPS and run `deploy/deploy.sh <sha>`.

`deploy/deploy.sh` rolls services one at a time (the broker queues absorb each gap), waits for each healthcheck, records
`deploy/.current-tag` / `.previous-tag`, and **automatically rolls back** to the previous tag if a health check fails.
Manual rollback: `REGISTRY=ghcr.io/<owner>/nexvendor bash deploy/rollback.sh`.

Required GitHub secrets: `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`. The workflow has not been run on GitHub from this
repository yet.

## Centralised logging

Every service uses pino with the service name in each line and the `x-correlation-id` (created by nginx/gateway, passed through
HTTP, stored on outbox events and copied into the broker envelope, so one id follows a request across services and events).
Set `LOG_FILE` (compose sets `/app/logs/<service>.log` on the shared `service_logs` volume) to get JSON lines ready for a
Logtail / Loki / Filebeat sidecar.

## The outage drill

```bash
docker compose stop payments-service          # or: node scripts/outage-demo.mjs payments-service --docker
# place orders in the UI: all are accepted (pending_payment); RabbitMQ UI shows payments.q backlog with 0 consumers
docker compose start payments-service         # backlog drains, orders become confirmed, each charged exactly once
```

Also try `docker compose stop rabbitmq`: orders are still accepted (outbox), and drain after the broker returns.

## Operations notes

* Dead letters: RabbitMQ UI → `*.dlq`. A message there failed 5 times; fix the cause, then shovel it back to the main queue.
* Outbox health: `GET /internal/outbox-stats` on payments (internal key) shows `pending` / `failing`.
* Scheduled payouts: `PAYOUT_CRON` (default `0 2 * * *` in compose); one run per hour-slot via an idempotency key, so several
  payments replicas cannot double-run.
* Backups: back up the `mongo_data` volume (or use Atlas snapshots) and `kyc_uploads` (private KYC documents).
