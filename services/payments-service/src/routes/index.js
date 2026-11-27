import { Router } from 'express';
import {
  extractUserFromHeaders,
  requireRole,
  requireInternalKey,
  sendSuccess,
  sendPaginated,
  badRequest,
  forbidden,
  notFound,
  outboxStats
} from '@marketplace/shared';
import { z } from 'zod';
import { getPaymentForOrder } from '../services/paymentService.js';
import { runPayouts, listPayouts } from '../services/payoutService.js';
import {
  getSettlementSummary,
  reconcile,
  getVendorEarnings,
  getAnalytics,
  listLedger
} from '../services/settlementService.js';
import { getVendorByUser } from '../lib/vendorClient.js';
import { Payout } from '../models/Payout.js';
import { Payment } from '../models/Payment.js';
import { Refund } from '../models/Refund.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const paymentRouter = Router();
paymentRouter.use(extractUserFromHeaders);

/** GET /api/payments/order/:orderId — customer (own) or admin */
paymentRouter.get(
  '/order/:orderId',
  requireRole('customer', 'admin'),
  wrap(async (req, res) => {
    const result = await getPaymentForOrder(req.params.orderId, req.user);
    if (!result) throw notFound('Payment not found for this order', 'PAYMENT_NOT_FOUND');
    sendSuccess(res, result);
  })
);

export const payoutRouter = Router();
payoutRouter.use(extractUserFromHeaders);

const runSchema = z.object({
  until: z.string().datetime().optional(),
  vendorId: z.string().regex(/^[a-f0-9]{24}$/i).optional()
});

/** POST /api/payouts/run — admin. Idempotency-Key REQUIRED (financial endpoint). */
payoutRouter.post(
  '/run',
  requireRole('admin'),
  wrap(async (req, res) => {
    const key = req.headers['idempotency-key'];
    if (!key || typeof key !== 'string' || !key.trim()) {
      throw badRequest('Header Idempotency-Key is required for payout runs', [], 'IDEMPOTENCY_KEY_REQUIRED');
    }
    const parsed = runSchema.safeParse(req.body || {});
    if (!parsed.success) throw badRequest('Validation failed', parsed.error.errors, 'VALIDATION_ERROR');

    const result = await runPayouts({
      ...parsed.data,
      idempotencyKey: key.trim(),
      runBy: `admin:${req.user.id}`,
      correlationId: req.correlationId
    });
    if (result.replayed) res.setHeader('Idempotent-Replay', 'true');
    sendSuccess(res, result, result.replayed ? 200 : 201);
  })
);

payoutRouter.get(
  '/',
  requireRole('admin'),
  wrap(async (req, res) => {
    const r = await listPayouts({ status: req.query.status, vendorId: req.query.vendorId, page: req.query.page, limit: req.query.limit });
    sendPaginated(res, r.payouts, r.page, r.limit, r.total);
  })
);

payoutRouter.get(
  '/:id',
  requireRole('admin', 'vendor'),
  wrap(async (req, res) => {
    const payout = await Payout.findById(req.params.id);
    if (!payout) throw notFound('Payout not found', 'PAYOUT_NOT_FOUND');
    if (req.user.role === 'vendor') {
      const vendor = await getVendorByUser(req.user.id, req.correlationId);
      if (!vendor || vendor.id !== payout.vendorId.toString()) throw forbidden('Not your payout', 'FORBIDDEN');
    }
    sendSuccess(res, payout.toJSON());
  })
);

/** Vendor-facing: /api/vendors/me/earnings and /api/vendors/me/payouts */
export const vendorFinanceRouter = Router();
vendorFinanceRouter.use(extractUserFromHeaders);
vendorFinanceRouter.use(requireRole('vendor'));

async function vendorOr404(req) {
  const vendor = await getVendorByUser(req.user.id, req.correlationId);
  if (!vendor) throw notFound('Vendor profile not found', 'VENDOR_NOT_FOUND');
  return vendor;
}

vendorFinanceRouter.get(
  '/earnings',
  wrap(async (req, res) => {
    const vendor = await vendorOr404(req);
    sendSuccess(res, { ...(await getVendorEarnings(vendor.id)), commissionPct: vendor.commissionPct, payoutAccountId: vendor.payoutAccountId || null });
  })
);

vendorFinanceRouter.get(
  '/payouts',
  wrap(async (req, res) => {
    const vendor = await vendorOr404(req);
    const r = await listPayouts({ vendorId: vendor.id, page: req.query.page, limit: req.query.limit });
    sendPaginated(res, r.payouts, r.page, r.limit, r.total);
  })
);

/** Admin settlement console */
export const settlementRouter = Router();
settlementRouter.use(extractUserFromHeaders);
settlementRouter.use(requireRole('admin'));

settlementRouter.get('/settlements/summary', wrap(async (req, res) => sendSuccess(res, await getSettlementSummary(req.query))));
settlementRouter.get('/settlements/reconcile', wrap(async (req, res) => sendSuccess(res, await reconcile())));
settlementRouter.get(
  '/settlements/ledger',
  wrap(async (req, res) => {
    const r = await listLedger(req.query);
    sendPaginated(res, r.entries, r.page, r.limit, r.total);
  })
);
settlementRouter.get('/analytics', wrap(async (req, res) => sendSuccess(res, await getAnalytics({ days: req.query.days || 30 }))));

/** Service-to-service (never exposed through the gateway) */
export const internalRouter = Router();
internalRouter.use(requireInternalKey);
internalRouter.get(
  '/stats',
  wrap(async (req, res) => {
    const s = await getSettlementSummary();
    const [payments, failed, refunds] = await Promise.all([
      Payment.countDocuments({ status: { $ne: 'failed' } }),
      Payment.countDocuments({ status: 'failed' }),
      Refund.countDocuments({ status: 'completed' })
    ]);
    sendSuccess(res, { ...s, vendors: undefined, ledgerByStatus: undefined, payments, failedPayments: failed, refunds });
  })
);

internalRouter.get(
  '/vendor-earnings/:vendorId',
  wrap(async (req, res) => sendSuccess(res, await getVendorEarnings(req.params.vendorId)))
);

internalRouter.get('/outbox-stats', wrap(async (req, res) => sendSuccess(res, await outboxStats())));
