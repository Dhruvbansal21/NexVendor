import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

import { createApp } from './app.js';
import { connectDB } from './config/db.js';
import { logger, startMessaging, startConsumer, assertRequiredSecrets } from '@marketplace/shared';
import {
  onPaymentSucceeded,
  onPaymentFailed,
  onStockReserved,
  onStockFailed,
  onPaymentRefunded
} from './services/orderService.js';
import { onRefundCompleted } from './services/returnService.js';

const PORT = process.env.PORT_ORDERS || 4004;

async function start() {
  assertRequiredSecrets();
  await connectDB(process.env.MONGO_URI_ORDERS);
  await startMessaging('order-service');
  await startConsumer({
    queue: 'orders.q',
    serviceName: 'Order-Service',
    handlers: {
      'payment.succeeded': onPaymentSucceeded,
      'payment.failed': onPaymentFailed,
      'stock.reserved': onStockReserved,
      'stock.failed': onStockFailed,
      'payment.refunded': onPaymentRefunded,
      'refund.completed': onRefundCompleted
    }
  });
  const app = createApp();

  const server = app.listen(PORT, () => {
    logger.info(`[Order-Service] running on port ${PORT}`);
  });

  process.on('SIGTERM', () => {
    logger.info('[Order-Service] SIGTERM received, closing server');
    server.close(() => process.exit(0));
  });

  process.on('SIGINT', () => {
    logger.info('[Order-Service] SIGINT received, closing server');
    server.close(() => process.exit(0));
  });
}

start().catch(err => {
  logger.error({ err }, '[Order-Service] Startup failed');
  process.exit(1);
});
