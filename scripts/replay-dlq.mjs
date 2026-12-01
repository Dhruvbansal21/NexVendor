#!/usr/bin/env node
/**
 * Move dead-lettered messages back onto their main queue so the consumer tries them again.
 *
 *   node scripts/replay-dlq.mjs <queue> [--dry-run]
 *   node scripts/replay-dlq.mjs payments.q
 *
 * A message lands in "<queue>.dlq" after failing BROKER_MAX_RETRIES times. Fix the cause first (deploy the
 * bug fix), then replay. Handlers are idempotent, so replaying a message that was partly processed is safe.
 */
import amqp from 'amqplib';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.env') });

const queue = process.argv.slice(2).find((a) => !a.startsWith('--'));
const dryRun = process.argv.includes('--dry-run');
if (!queue) {
  console.error('usage: node scripts/replay-dlq.mjs <queue> [--dry-run]   e.g. payments.q');
  process.exit(1);
}

const conn = await amqp.connect(process.env.RABBITMQ_URL || 'amqp://guest:guest@127.0.0.1:5672');
const ch = await conn.createChannel();
const dlq = `${queue}.dlq`;

const { messageCount } = await ch.checkQueue(dlq);
console.log(`${dlq}: ${messageCount} dead-lettered message(s)`);

let moved = 0;
if (!dryRun) {
  for (let i = 0; i < messageCount; i += 1) {
    const msg = await ch.get(dlq, { noAck: false });
    if (!msg) break;
    let type = '?';
    try {
      type = JSON.parse(msg.content.toString()).type;
    } catch {
      /* keep '?' */
    }
    ch.sendToQueue(queue, msg.content, {
      persistent: true,
      contentType: 'application/json',
      messageId: msg.properties.messageId,
      headers: { 'x-retries': 0, 'x-replayed': true }
    });
    ch.ack(msg);
    moved += 1;
    console.log(`  replayed ${type} (${msg.properties.messageId})`);
  }
}
console.log(dryRun ? 'dry run: nothing moved' : `moved ${moved} message(s) back to ${queue}`);
await ch.close();
await conn.close();
