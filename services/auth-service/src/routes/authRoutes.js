import { Router } from 'express';
import {
  handleRegister,
  handleLogin,
  handleMe,
  handleUpdateMe,
  handleAddAddress,
  handleSetDefaultAddress,
  handleDeleteAddress
} from '../controllers/authController.js';
import {
  registerSchema,
  loginSchema,
  updateProfileSchema,
  addressSchema,
  validateBody
} from '../validators/authValidator.js';
import { extractUserFromHeaders, requireRole } from '@marketplace/shared';

export const authRouter = Router();

authRouter.post('/register', validateBody(registerSchema), handleRegister);
authRouter.post('/login', validateBody(loginSchema), handleLogin);
authRouter.get('/me', extractUserFromHeaders, handleMe);
authRouter.patch('/me', extractUserFromHeaders, validateBody(updateProfileSchema), handleUpdateMe);
authRouter.post('/me/addresses', extractUserFromHeaders, requireRole('customer'), validateBody(addressSchema), handleAddAddress);
authRouter.patch('/me/addresses/:addressId/default', extractUserFromHeaders, requireRole('customer'), handleSetDefaultAddress);
authRouter.delete('/me/addresses/:addressId', extractUserFromHeaders, requireRole('customer'), handleDeleteAddress);
