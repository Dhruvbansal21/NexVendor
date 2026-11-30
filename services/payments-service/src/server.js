import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
process.env.SERVICE_NAME = 'payments-service';

import cron from 'node-cron';
import { createApp } from './app.js';
import { connectDB } from './config/db.js';
import { logger, startMessaging, startConsumer, assertRequiredSecrets } from '@marketplace/shared';
import {
  handleOrderCreated,
  handleStockFailed,
  handleSubOrderCancelled,
  handleSubOrderDelivered,
  handleRefundRequested
} from './services/paymentService.js';
import { runPayouts } from './services/payoutService.js';

const PORT = process.env.PORT_PAYMENTS || 4005;

async function start() {
  assertRequiredSecrets();
  await connectDB(process.env.MONGO_URI_PAYMENTS);
  await startMessaging('payments-service');

  await startConsumer({
    queue: 'payments.q',
    serviceName: 'Payments-Service',
    handlers: {
      'order.created': handleOrderCreated,
      'stock.failed': handleStockFailed,
      'suborder.cancelled': handleSubOrderCancelled,
      'suborder.delivered': handleSubOrderDelivered,
      'refund.requested': handleRefundRequested
    }
  });

  // Scheduled settlement job (e.g. PAYOUT_CRON="0 2 * * *"). Disabled unless configured.
  if (process.env.PAYOUT_CRON && cron.validate(process.env.PAYOUT_CRON)) {
    cron.schedule(process.env.PAYOUT_CRON, () => {
      const slot = new Date().toISOString().slice(0, 13); // one run per hour-slot across replicas
      runPayouts({ idempotencyKey: `scheduled:${slot}`, runBy: 'scheduler' })
        .then((r) => logger.info({ created: r.payoutsCreated, net: r.totalNetPaise }, '[Payments] scheduled payout run finished'))
        .catch((err) => logger.error({ err: err.message }, '[Payments] scheduled payout run failed'));
    });
    logger.info(`[Payments-Service] payout scheduler armed: ${process.env.PAYOUT_CRON}`);
  }

  const app = createApp();
  const server = app.listen(PORT, () => logger.info(`[Payments-Service] running on port ${PORT}`));

  const shutdown = (sig) => {
    logger.info(`[Payments-Service] ${sig} received, closing server`);
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start().catch((err) => {
  logger.error({ err }, '[Payments-Service] Startup failed');
  process.exit(1);
});
