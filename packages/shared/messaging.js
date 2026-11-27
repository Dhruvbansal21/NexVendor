import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { logger } from './logger.js';
import { getBroker, buildEnvelope } from './broker.js';

/**
 * Transactional outbox + idempotent inbox, one pair per service database.
 *
 *  OUTBOX  — a service never publishes to the broker inside a request. It writes an
 *            OutboxEvent row in the SAME transaction as its state change; a relay
 *            then publishes it (with publisher confirms) and stamps publishedAt.
 *            Crash between commit and publish ⇒ the relay publishes on restart.
 *            Broker down ⇒ rows accumulate and drain when it returns.
 *
 *  INBOX   — at-least-once delivery means duplicates. Every consumed event id is
 *            recorded in ProcessedEvent (unique index) so replays are no-ops.
 */

const outboxSchema = new mongoose.Schema(
  {
    eventId: { type: String, required: true, unique: true },
    type: { type: String, required: true, index: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    correlationId: { type: String, default: null },
    // Logical idempotency: emitting the same business event twice is a no-op.
    dedupeKey: { type: String, default: null },
    publishedAt: { type: Date, default: null },
    attempts: { type: Number, default: 0 },
    lastError: { type: String, default: null },
    nextAttemptAt: { type: Date, default: () => new Date() },
    lockedUntil: { type: Date, default: null }
  },
  { timestamps: true }
);
outboxSchema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } });
outboxSchema.index({ publishedAt: 1, nextAttemptAt: 1 });

const inboxSchema = new mongoose.Schema(
  {
    eventId: { type: String, required: true, unique: true },
    type: { type: String, required: true },
    processedAt: { type: Date, default: () => new Date() }
  },
  { timestamps: false }
);
// Keep 30 days of history, then let Mongo expire it.
inboxSchema.index({ processedAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

export const OutboxEvent = mongoose.models.OutboxEvent || mongoose.model('OutboxEvent', outboxSchema);
export const ProcessedEvent = mongoose.models.ProcessedEvent || mongoose.model('ProcessedEvent', inboxSchema);

/**
 * Queue an event for publication. Pass `session` to make it atomic with your state change.
 * Returns the stored event, or null when `dedupeKey` shows it was already emitted.
 */
export async function emitEvent(type, payload, { session = null, dedupeKey = null, correlationId = null } = {}) {
  const doc = {
    eventId: crypto.randomUUID(),
    type,
    payload,
    correlationId,
    dedupeKey
  };
  try {
    const [created] = await OutboxEvent.create([doc], session ? { session } : undefined);
    kickRelay();
    return created;
  } catch (err) {
    if (err.code === 11000) return null; // already emitted (idempotent re-run)
    throw err;
  }
}

/**
 * Run `fn(session)` in a Mongo transaction when the deployment supports it
 * (Atlas / replica set). On a standalone mongod, transactions are impossible, so we
 * degrade to a plain sequence — still safe because every step is idempotent.
 */
export async function runInTransaction(fn) {
  let session;
  try {
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } catch (err) {
    const msg = String(err?.message || '');
    const unsupported =
      err?.code === 20 || /replica set|Transaction numbers|transactions are not supported/i.test(msg);
    if (unsupported) {
      logger.debug('[Outbox] transactions unavailable on this deployment, running without');
      return fn(null);
    }
    throw err;
  } finally {
    await session?.endSession();
  }
}

/* ------------------------------ relay ------------------------------ */
let relayTimer = null;
let relayRunning = false;
let relayKick = false;
const RELAY_INTERVAL_MS = Number(process.env.OUTBOX_POLL_MS || 1000);
const RELAY_BATCH = 50;
const LOCK_MS = 30_000;

function kickRelay() {
  if (relayTimer) {
    relayKick = true;
    setImmediate(() => relayOnce().catch(() => {}));
  }
}

export async function relayOnce() {
  if (relayRunning) return 0;
  relayRunning = true;
  let published = 0;
  try {
    const broker = getBroker();
    for (let i = 0; i < RELAY_BATCH; i += 1) {
      const now = new Date();
      // Claim one row (multi-instance safe).
      const row = await OutboxEvent.findOneAndUpdate(
        {
          publishedAt: null,
          nextAttemptAt: { $lte: now },
          $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }]
        },
        { $set: { lockedUntil: new Date(now.getTime() + LOCK_MS) } },
        { sort: { createdAt: 1 }, new: true }
      );
      if (!row) break;

      try {
        const envelope = buildEnvelope(row.type, row.payload, {
          id: row.eventId,
          correlationId: row.correlationId,
          dedupeKey: row.dedupeKey
        });
        await broker.publish(envelope);
        await OutboxEvent.updateOne(
          { _id: row._id },
          { $set: { publishedAt: new Date(), lockedUntil: null, lastError: null }, $inc: { attempts: 1 } }
        );
        published += 1;
      } catch (err) {
        const attempts = row.attempts + 1;
        const backoff = Math.min(1000 * 2 ** Math.min(attempts, 6), 60_000);
        await OutboxEvent.updateOne(
          { _id: row._id },
          {
            $set: {
              lockedUntil: null,
              lastError: String(err.message).slice(0, 300),
              nextAttemptAt: new Date(Date.now() + backoff),
              attempts
            }
          }
        );
        logger.warn({ err: err.message, type: row.type, attempts }, '[Outbox] publish failed, will retry');
        break; // broker is probably down; stop hammering it this tick
      }
    }
  } finally {
    relayRunning = false;
    if (relayKick) {
      relayKick = false;
    }
  }
  return published;
}

export function startOutboxRelay() {
  if (relayTimer) return;
  relayTimer = setInterval(() => relayOnce().catch((e) => logger.error({ err: e.message }, '[Outbox] relay error')), RELAY_INTERVAL_MS);
  relayTimer.unref?.();
  logger.info(`[Outbox] relay started (poll ${RELAY_INTERVAL_MS}ms)`);
}

export function stopOutboxRelay() {
  if (relayTimer) clearInterval(relayTimer);
  relayTimer = null;
}

export async function outboxStats() {
  const [pending, published, failing] = await Promise.all([
    OutboxEvent.countDocuments({ publishedAt: null }),
    OutboxEvent.countDocuments({ publishedAt: { $ne: null } }),
    OutboxEvent.countDocuments({ publishedAt: null, attempts: { $gt: 0 } })
  ]);
  return { pending, published, failing };
}

/* ------------------------------ consumer ------------------------------ */

/**
 * Start consuming `queue`. `handlers` maps event type → async (payload, envelope) => void.
 * Unknown types are acknowledged and ignored (the queue may be bound to '#').
 * Handlers MUST be idempotent; the inbox is a second line of defence.
 */
export async function startConsumer({ queue, handlers, serviceName }) {
  const broker = getBroker();
  await broker.consume(queue, async (envelope) => {
    const handler = handlers[envelope.type];
    if (!handler) return;

    const seen = await ProcessedEvent.exists({ eventId: envelope.id });
    if (seen) {
      logger.info({ type: envelope.type, eventId: envelope.id }, `[${serviceName}] duplicate event ignored (inbox)`);
      return;
    }

    const started = Date.now();
    await handler(envelope.payload, envelope);

    try {
      await ProcessedEvent.create({ eventId: envelope.id, type: envelope.type });
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
    logger.info(
      { type: envelope.type, eventId: envelope.id, correlationId: envelope.correlationId, ms: Date.now() - started },
      `[${serviceName}] event handled`
    );
  });
  logger.info(`[${serviceName}] consuming ${queue}`);
}

/** Convenience: connect broker + start relay. Call after the DB is connected. */
export async function startMessaging(serviceName) {
  process.env.SERVICE_NAME = serviceName;
  const broker = getBroker();
  // Do not block startup on the broker: the outbox absorbs publishes until it is up.
  broker.connect().catch((err) => logger.error({ err: err.message }, '[Broker] connect failed'));
  startOutboxRelay();
}
