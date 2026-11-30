import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { correlationIdMiddleware, errorHandler, notFound } from '@marketplace/shared';
import { apiLimiter } from './middleware/rateLimit.js';
import { createGatewayRouter } from './routes/proxy.js';
import { dashboardRouter } from './dashboards/index.js';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(cors({
    origin: (origin, callback) => callback(null, true),
    credentials: true,
    exposedHeaders: ['x-correlation-id', 'Idempotent-Replay']
  }));

  app.use(correlationIdMiddleware);
  app.use(apiLimiter);

  // Health check endpoint
  app.get('/health', (req, res) => {
    res.json({
      status: 'OK',
      service: 'gateway',
      environment: process.env.NODE_ENV || 'development',
      uptime: process.uptime(),
      timestamp: new Date().toISOString()
    });
  });

  // Aggregated health: one call shows which service is down (used by the outage demo)
  app.get('/health/all', async (req, res) => {
    const targets = {
      auth: process.env.AUTH_URL || 'http://127.0.0.1:4001',
      vendor: process.env.VENDOR_URL || 'http://127.0.0.1:4002',
      catalogue: process.env.CATALOGUE_URL || 'http://127.0.0.1:4003',
      orders: process.env.ORDERS_URL || 'http://127.0.0.1:4004',
      payments: process.env.PAYMENTS_URL || 'http://127.0.0.1:4005',
      notifications: process.env.NOTIFICATIONS_URL || 'http://127.0.0.1:4006'
    };
    const entries = await Promise.all(
      Object.entries(targets).map(async ([name, url]) => {
        try {
          const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(4000) });
          return [name, await r.json()];
        } catch (err) {
          return [name, { status: 'DOWN', error: err.message }];
        }
      })
    );
    const services = Object.fromEntries(entries);
    const statuses = Object.values(services);
    const healthyCount = statuses.filter((s) => s.status === 'OK').length;
    const allHealthy = healthyCount === statuses.length;
    res.status(allHealthy ? 200 : 503).json({
      gateway: 'OK',
      healthyCount,
      totalCount: statuses.length,
      checkedAt: new Date().toISOString(),
      services
    });
  });

  // Mount dashboard composition routes (P6)
  app.use('/api/dashboard', dashboardRouter);

  // Mount proxy routes to downstream services
  app.use(createGatewayRouter());

  // 404 handler
  app.use((req, res, next) => {
    next(notFound(`Route not found on Gateway: ${req.method} ${req.originalUrl}`));
  });

  // Global error handler
  app.use(errorHandler);

  return app;
}
