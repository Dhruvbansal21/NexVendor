import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { correlationIdMiddleware, errorHandler, notFound, rejectOperatorQuery } from '@marketplace/shared';
import { apiLimiter, loginLimiter } from './middleware/rateLimit.js';
import { buildCorsOptions } from './middleware/cors.js';
import { collectHealth } from './health.js';
import { createGatewayRouter } from './routes/proxy.js';
import { dashboardRouter } from './dashboards/index.js';

export function createApp() {
  const app = express();

  // Behind nginx the client IP is in X-Forwarded-For; without this every user shares one rate-limit bucket.
  // Set TRUST_PROXY=1 when running behind exactly one reverse proxy (docker-compose does).
  if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);

  app.use(helmet());
  app.use(cors(buildCorsOptions()));

  app.use(correlationIdMiddleware);
  app.use(apiLimiter);
  app.post('/api/auth/login', loginLimiter); // counts failed logins only
  app.use(rejectOperatorQuery);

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
    const { allHealthy, ...report } = await collectHealth();
    res.status(allHealthy ? 200 : 503).json(report);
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
