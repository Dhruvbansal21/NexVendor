import { Router } from 'express';
import { extractUserFromHeaders, requireRole, sendSuccess } from '@marketplace/shared';
import * as returns from '../services/returnService.js';
import {
  createReturnSchema,
  decideReturnSchema,
  disputeSchema,
  resolveDisputeSchema,
  validateBody
} from '../validators/orderValidator.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** /api/returns — customer side */
export const customerReturnRouter = Router();
customerReturnRouter.use(extractUserFromHeaders, requireRole('customer'));

customerReturnRouter.post(
  '/',
  validateBody(createReturnSchema),
  wrap(async (req, res) => sendSuccess(res, await returns.createReturn(req.user.id, req.body, req.correlationId), 201))
);
customerReturnRouter.get('/mine', wrap(async (req, res) => sendSuccess(res, await returns.listMyReturns(req.user.id))));
customerReturnRouter.post(
  '/:id/dispute',
  validateBody(disputeSchema),
  wrap(async (req, res) => sendSuccess(res, await returns.openDispute(req.user.id, req.params.id, req.body.reason, req.correlationId)))
);

/** /api/vendors/me/returns — vendor side (mounted under the vendor order router prefix) */
export const vendorReturnRouter = Router();
vendorReturnRouter.use(extractUserFromHeaders, requireRole('vendor'));
vendorReturnRouter.get('/returns', wrap(async (req, res) => sendSuccess(res, await returns.listVendorReturns(req.user.id, req.correlationId))));
vendorReturnRouter.patch(
  '/returns/:id',
  validateBody(decideReturnSchema),
  wrap(async (req, res) => sendSuccess(res, await returns.decideReturn(req.user.id, req.params.id, req.body, req.correlationId)))
);

/** /api/admin/disputes */
export const adminDisputeRouter = Router();
adminDisputeRouter.use(extractUserFromHeaders, requireRole('admin'));
adminDisputeRouter.get('/', wrap(async (req, res) => sendSuccess(res, await returns.listDisputes({ status: req.query.status }))));
adminDisputeRouter.patch(
  '/:id',
  validateBody(resolveDisputeSchema),
  wrap(async (req, res) => sendSuccess(res, await returns.resolveDispute(req.user.id, req.params.id, req.body, req.correlationId)))
);
