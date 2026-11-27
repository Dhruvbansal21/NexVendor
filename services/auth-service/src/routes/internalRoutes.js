import { Router } from 'express';
import { handleInternalStats } from '../controllers/authController.js';
import { requireInternalKey, sendSuccess, notFound } from '@marketplace/shared';
import { User } from '../models/User.js';

export const internalRouter = Router();

internalRouter.get('/stats', requireInternalKey, handleInternalStats);

// Used by notifications-service to resolve a recipient's contact details.
internalRouter.get('/users/:id', requireInternalKey, async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return next(notFound('User not found', 'USER_NOT_FOUND'));
    return sendSuccess(res, { id: user.id, name: user.name, email: user.email, role: user.role }, 200);
  } catch (err) {
    next(err);
  }
});
