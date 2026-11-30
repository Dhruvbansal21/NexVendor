import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
process.env.SERVICE_NAME = 'notifications-service';

import mongoose from 'mongoose';
import { createApp } from './app.js';
import { handlers } from './services/notifier.js';
import { logger, getMongoUri, getMongoOptions, sanitizeMongoUri, startMessaging, startConsumer, assertRequiredSecrets } from '@marketplace/shared';

const PORT = process.env.PORT_NOTIFICATIONS || 4006;

async function start() {
  assertRequiredSecrets();
  const uri = process.env.MONGO_URI_NOTIFICATIONS || getMongoUri('MONGO_URI_NOTIFICATIONS', 'marketplace_notifications');
  await mongoose.connect(uri, getMongoOptions());
  logger.info(`[Notifications-Service] Connected to MongoDB at ${sanitizeMongoUri(uri)}`);

  await startMessaging('notifications-service');
  await startConsumer({ queue: 'notifications.q', serviceName: 'Notifications-Service', handlers });

  const server = createApp().listen(PORT, () => logger.info(`[Notifications-Service] running on port ${PORT}`));
  const shutdown = (sig) => {
    logger.info(`[Notifications-Service] ${sig} received, closing server`);
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start().catch((err) => {
  logger.error({ err }, '[Notifications-Service] Startup failed');
  process.exit(1);
});
