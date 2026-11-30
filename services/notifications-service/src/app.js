import express from 'express';
import { rejectOperatorQuery, trustGatewayHeaders } from '@marketplace/shared';
import mongoose from 'mongoose';
import {
  correlationIdMiddleware,
  errorHandler,
  notFound,
  extractUserFromHeaders,
  requireRole,
  sendSuccess,
  getBroker
} from '@marketplace/shared';
import { Notification } from './models/Notification.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function createApp() {
  const app = express();
  app.use(express.json());
  app.use(trustGatewayHeaders); // identity headers are only believed when sent by the gateway
  app.use(rejectOperatorQuery); // blocks ?status[$ne]=x style NoSQL operator injection
  app.use(correlationIdMiddleware);

  app.get('/health', (req, res) =>
    res.json({
      status: 'OK',
      service: 'notifications-service',
      uptime: process.uptime(),
      db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      broker: getBroker().connected ? 'connected' : 'disconnected'
    })
  );

  const router = express.Router();
  router.use(extractUserFromHeaders);
  router.use(requireRole('customer', 'vendor', 'admin'));

  const mine = (user) => ({
    $or: [{ userId: user.id }, ...(user.role === 'admin' ? [{ role: 'admin' }] : [])]
  });

  router.get(
    '/',
    wrap(async (req, res) => {
      const limit = Math.min(Number(req.query.limit) || 20, 100);
      const q = mine(req.user);
      const [items, unread] = await Promise.all([
        Notification.find(q).sort({ createdAt: -1 }).limit(limit),
        Notification.countDocuments({ ...q, read: false })
      ]);
      sendSuccess(res, { items: items.map((n) => n.toJSON()), unread });
    })
  );

  router.post(
    '/read-all',
    wrap(async (req, res) => {
      const r = await Notification.updateMany({ ...mine(req.user), read: false }, { $set: { read: true } });
      sendSuccess(res, { updated: r.modifiedCount });
    })
  );

  router.patch(
    '/:id/read',
    wrap(async (req, res) => {
      const n = await Notification.findOneAndUpdate({ _id: req.params.id, ...mine(req.user) }, { $set: { read: true } }, { new: true });
      if (!n) throw notFound('Notification not found', 'NOTIFICATION_NOT_FOUND');
      sendSuccess(res, n.toJSON());
    })
  );

  app.use('/api/notifications', router);
  app.use((req, res, next) => next(notFound(`Route not found on Notifications Service: ${req.method} ${req.originalUrl}`)));
  app.use(errorHandler);
  return app;
}
