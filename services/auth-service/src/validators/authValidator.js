import { z } from 'zod';
import { badRequest } from '@marketplace/shared';

export const registerSchema = z.object({
  name: z.string()
    .min(2, 'Name must be at least 2 characters')
    .max(100, 'Name must not exceed 100 characters')
    .trim(),
  email: z.string()
    .email('Invalid email address')
    .max(255, 'Email must not exceed 255 characters')
    .transform(val => val.toLowerCase().trim()),
  password: z.string()
    .min(6, 'Password must be at least 6 characters')
    .max(128, 'Password must not exceed 128 characters'),
  role: z.enum(['customer', 'vendor'], {
    errorMap: () => ({ message: 'Role must be customer or vendor only. Admin cannot self-register.' })
  })
});

export const loginSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(1, 'Password is required')
});

export const updateProfileSchema = z.object({
  name: z.string()
    .min(2, 'Name must be at least 2 characters')
    .max(100, 'Name must not exceed 100 characters')
    .trim()
    .optional(),
  phone: z.string()
    .max(30, 'Phone number must not exceed 30 characters')
    .trim()
    .optional()
});

export const addressSchema = z.object({
  label: z.string().max(40, 'Label must not exceed 40 characters').trim().optional().default('Home'),
  fullName: z.string().min(2, 'Full name is required').max(100).trim(),
  phone: z.string().min(5, 'Phone number is required').max(30).trim(),
  street: z.string().min(3, 'Street address is required').max(200).trim(),
  city: z.string().min(2, 'City is required').max(80).trim(),
  state: z.string().min(2, 'State is required').max(80).trim(),
  postalCode: z.string().min(4, 'Postal code is required').max(20).trim(),
  country: z.string().max(60).trim().optional().default('India'),
  isDefault: z.boolean().optional().default(false)
});

export function validateBody(schema) {
  return (req, res, next) => {
    if (req.body?.role === 'admin') {
      return next(badRequest('Admin self-registration is strictly prohibited', [], 'CANNOT_REGISTER_AS_ADMIN'));
    }
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const details = result.error.errors.map(e => ({
        path: e.path.join('.'),
        message: e.message
      }));
      return next(badRequest('Validation failed', details, 'VALIDATION_ERROR'));
    }
    req.body = result.data;
    next();
  };
}
