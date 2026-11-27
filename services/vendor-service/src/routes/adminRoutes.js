import { Router } from 'express';
import { handleVerify, handleReject, handleSuspend, handleReinstate, handleSetCommission } from '../controllers/vendorController.js';
import { rejectSchema, suspendSchema, commissionSchema, validateBody } from '../validators/vendorValidator.js';
import { extractUserFromHeaders, requireRole } from '@marketplace/shared';

export const adminVendorRouter = Router();

adminVendorRouter.use(extractUserFromHeaders);
adminVendorRouter.use(requireRole('admin'));

adminVendorRouter.patch('/:id/verify', handleVerify);
adminVendorRouter.patch('/:id/reject', validateBody(rejectSchema), handleReject);
adminVendorRouter.patch('/:id/suspend', validateBody(suspendSchema), handleSuspend);
adminVendorRouter.patch('/:id/reinstate', handleReinstate);
adminVendorRouter.patch('/:id/commission', validateBody(commissionSchema), handleSetCommission);
