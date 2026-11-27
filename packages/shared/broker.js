import crypto from 'node:crypto';
import { logger } from './logger.js';

/**
 * Message broker abstraction.
 *
 * Production / dev driver : RabbitMQ (AMQP 0-9-1) via amqplib.
 * Unit-test driver        : in-process memory broker (BROKER_DRIVER=memory).
 *
 * Topology (declared idempotently by every service on connect, so a service can
 * publish before the consumer has ever started and the message still waits in
 * the consumer's durable queue — this is what lets the queue absorb an outage):
 *
 *   exchange  marketplace.events   (topic, durable)
 *   queue     <name>               durable, bound to its routing keys
 *   queue     <name>.retry         TTL = RETRY_DELAY_MS, dead-letters back to <name>
 *   queue     <name>.dlq           parking lot after MAX_RETRIES failures
 *
 * Delivery semantics are AT-LEAST-ONCE. Exactly-once *effect* is achieved by
 * consumers being idempotent (inbox table + natural business keys).
 */

export const EXCHANGE = 'marketplace.events';

export const TOPOLOGY = {
  'payments.q': [
    'order.created',
    'stock.failed',
    'suborder.cancelled',
    'suborder.delivered',
    'refund.requested'
  ],
  'catalogue.q': ['payment.succeeded', 'suborder.cancelled'],
  'orders.q': [
    'payment.succeeded',
    'payment.failed',
    'stock.reserved',
    'stock.failed',
    'payment.refunded',
    'refund.completed',
    'refund.failed'
  ],
  'notifications.q': ['#']
};

const MAX_RETRIES = Number(process.env.BROKER_MAX_RETRIES || 5);
const RETRY_DELAY_MS = Number(process.env.BROKER_RETRY_DELAY_MS || 3000);

export function buildEnvelope(type, payload, { correlationId, producer, id, dedupeKey } = {}) {
  return {
    id: id || crypto.randomUUID(),
    type,
    occurredAt: new Date().toISOString(),
    correlationId: correlationId || null,
    producer: producer || process.env.SERVICE_NAME || 'unknown',
    dedupeKey: dedupeKey || null,
    payload
  };
}

/* ------------------------------------------------------------------ */
/* In-memory driver (unit tests only)                                  */
/* ------------------------------------------------------------------ */
class MemoryBroker {
  constructor() {
    this.queues = new Map(); // name -> { keys, handlers: [], messages: [] }
    this.connected = false;
  }

  async connect() {
    this.connected = true;
    for (const [name, keys] of Object.entries(TOPOLOGY)) {
      if (!this.queues.has(name)) this.queues.set(name, { keys, handler: null, backlog: [] });
    }
  }

  matches(pattern, type) {
    if (pattern === '#') return true;
    return pattern === type;
  }

  async publish(envelope) {
    for (const [, q] of this.queues) {
      if (q.keys.some((k) => this.matches(k, envelope.type))) {
        if (q.handler) {
          await q.handler(envelope);
        } else {
          q.backlog.push(envelope);
        }
      }
    }
    return true;
  }

  async consume(queue, handler) {
    const q = this.queues.get(queue);
    q.handler = handler;
    while (q.backlog.length) await handler(q.backlog.shift());
  }

  async queueDepth(queue) {
    const q = this.queues.get(queue);
    return q ? q.backlog.length : 0;
  }

  async close() {
    this.connected = false;
  }
}

/* ------------------------------------------------------------------ */
/* RabbitMQ driver                                                      */
/* ------------------------------------------------------------------ */
class AmqpBroker {
  constructor(url) {
    this.url = url;
    this.connection = null;
    this.pubChannel = null;
    this.consumers = new Map(); // queue -> handler (re-registered after reconnect)
    this.closing = false;
    this.connecting = null;
    this.connected = false;
  }

  async connect() {
    if (this.connecting) return this.connecting;
    this.connecting = this._connectWithRetry().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  async _connectWithRetry() {
    const amqp = (await import('amqplib')).default;
    let attempt = 0;
    // Keep trying forever: a service must survive the broker starting after it does.
    for (;;) {
      try {
        const conn = await amqp.connect(this.url, { heartbeat: 15 });
        conn.on('error', (err) => logger.warn({ err: err.message }, '[Broker] connection error'));
        conn.on('close', () => {
          this.connected = false;
          if (this.closing) return;
          logger.warn('[Broker] connection closed — reconnecting');
          setTimeout(() => this.connect().catch(() => {}), 1000);
        });
        this.connection = conn;
        this.pubChannel = await conn.createConfirmChannel();
        this.pubChannel.on('error', (err) => logger.warn({ err: err.message }, '[Broker] publish channel error'));
        await this._assertTopology(this.pubChannel);
        this.connected = true;
        logger.info('[Broker] connected to RabbitMQ and topology asserted');
        for (const [queue, handler] of this.consumers) {
          await this._startConsumer(queue, handler);
        }
        return;
      } catch (err) {
        attempt += 1;
        const delay = Math.min(1000 * attempt, 5000);
        logger.warn({ err: err.message, attempt }, `[Broker] connect failed, retrying in ${delay}ms`);
        await new Promise((r) => setTimeout(r, delay));
        if (this.closing) return;
      }
    }
  }

  async _assertTopology(ch) {
    await ch.assertExchange(EXCHANGE, 'topic', { durable: true });
    for (const [queue, keys] of Object.entries(TOPOLOGY)) {
      await ch.assertQueue(queue, { durable: true });
      await ch.assertQueue(`${queue}.retry`, {
        durable: true,
        arguments: {
          'x-message-ttl': RETRY_DELAY_MS,
          'x-dead-letter-exchange': '',
          'x-dead-letter-routing-key': queue
        }
      });
      await ch.assertQueue(`${queue}.dlq`, { durable: true });
      for (const key of keys) await ch.bindQueue(queue, EXCHANGE, key);
    }
  }

  /** Resolves only after the broker has confirmed the message (publisher confirm). */
  async publish(envelope) {
    if (!this.connected || !this.pubChannel) throw new Error('Broker not connected');
    const body = Buffer.from(JSON.stringify(envelope));
    await new Promise((resolve, reject) => {
      this.pubChannel.publish(
        EXCHANGE,
        envelope.type,
        body,
        {
          persistent: true,
          contentType: 'application/json',
          messageId: envelope.id,
          correlationId: envelope.correlationId || undefined,
          timestamp: Date.now(),
          type: envelope.type,
          headers: { 'x-retries': 0 }
        },
        (err) => (err ? reject(err) : resolve())
      );
    });
    return true;
  }

  async consume(queue, handler) {
    this.consumers.set(queue, handler);
    if (this.connected) await this._startConsumer(queue, handler);
  }

  async _startConsumer(queue, handler) {
    const ch = await this.connection.createChannel();
    ch.on('error', (err) => logger.warn({ err: err.message, queue }, '[Broker] consumer channel error'));
    await ch.prefetch(Number(process.env.BROKER_PREFETCH || 10));
    await ch.consume(queue, async (msg) => {
      if (!msg) return;
      let envelope;
      try {
        envelope = JSON.parse(msg.content.toString());
      } catch (err) {
        logger.error({ queue }, '[Broker] unparseable message → DLQ');
        ch.sendToQueue(`${queue}.dlq`, msg.content, { persistent: true });
        return ch.ack(msg);
      }

      try {
        await handler(envelope);
        ch.ack(msg);
      } catch (err) {
        const retries = Number(msg.properties.headers?.['x-retries'] || 0);
        if (retries >= MAX_RETRIES) {
          logger.error(
            { err: err.message, queue, type: envelope.type, eventId: envelope.id },
            '[Broker] max retries exceeded → dead-letter queue'
          );
          ch.sendToQueue(`${queue}.dlq`, msg.content, {
            persistent: true,
            headers: { ...msg.properties.headers, 'x-error': String(err.message).slice(0, 500) }
          });
        } else {
          logger.warn(
            { err: err.message, queue, type: envelope.type, retries: retries + 1 },
            '[Broker] handler failed → scheduled for retry'
          );
          ch.sendToQueue(`${queue}.retry`, msg.content, {
            persistent: true,
            contentType: 'application/json',
            messageId: msg.properties.messageId,
            headers: { ...msg.properties.headers, 'x-retries': retries + 1 }
          });
        }
        ch.ack(msg);
      }
    });
  }

  async queueDepth(queue) {
    const ch = await this.connection.createChannel();
    try {
      const q = await ch.checkQueue(queue);
      return q.messageCount;
    } finally {
      await ch.close();
    }
  }

  async close() {
    this.closing = true;
    try {
      await this.connection?.close();
    } catch {
      /* already closed */
    }
  }
}

let singleton = null;

export function getBroker() {
  if (singleton) return singleton;
  const driver = process.env.BROKER_DRIVER || 'amqp';
  singleton =
    driver === 'memory'
      ? new MemoryBroker()
      : new AmqpBroker(process.env.RABBITMQ_URL || 'amqp://guest:guest@127.0.0.1:5672');
  return singleton;
}

export function resetBrokerForTests() {
  singleton = null;
}
