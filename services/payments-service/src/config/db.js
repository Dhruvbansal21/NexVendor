import mongoose from 'mongoose';
import { logger, getMongoUri, sanitizeMongoUri, getMongoOptions } from '@marketplace/shared';

export async function connectDB(uri) {
  const mongoUri = uri || getMongoUri('MONGO_URI_PAYMENTS', 'marketplace_payments');
  await mongoose.connect(mongoUri, getMongoOptions());
  logger.info(`[Payments-Service] Connected to MongoDB at ${sanitizeMongoUri(mongoUri)}`);
}
