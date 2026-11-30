import express from 'express';
import { rejectOperatorQuery, trustGatewayHeaders } from '@marketplace/shared';
import mongoose from 'mongoose';
import { correlationIdMiddleware, errorHandler, notFound, getBroker } from '@marketplace/shared';
import {
  paymentRouter,
  payoutRouter,
  vendorFinanceRouter,
  settlementRouter,
  internalRouter
} from './routes/index.js';

export function createApp() {
  const app = express();
  app.use(express.json());
  app.use(trustGatewayHeaders); // identity headers are only believed when sent by the gateway
  app.use(rejectOperatorQuery); // blocks ?status[$ne]=x style NoSQL operator injection
  app.use(correlationIdMiddleware);

  app.get('/health', (req, res) => {
    res.json({
      status: 'OK',
      service: 'payments-service',
      uptime: process.uptime(),
      db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      broker: getBroker().connected ? 'connected' : 'disconnected'
    });
  });

  app.use('/api/payments', paymentRouter);
  app.use('/api/payouts', payoutRouter);
  app.use('/api/vendors/me', vendorFinanceRouter);
  app.use('/api/admin', settlementRouter);
  app.use('/internal', internalRouter);

  app.use((req, res, next) => next(notFound(`Route not found on Payments Service: ${req.method} ${req.originalUrl}`)));
  app.use(errorHandler);
  return app;
}
