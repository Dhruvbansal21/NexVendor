import { z } from 'zod';
import { badRequest } from '@marketplace/shared';

// Sane upper bounds so one request cannot ask for an absurd cart or quantity.
export const MAX_ORDER_LINES = 50;
export const MAX_QTY_PER_LINE = 1000;

export const createOrderSchema = z.object({
  items: z.array(
    z.object({
      productId: z.string().min(1, 'productId is required'),
      qty: z.number().int().min(1).max(MAX_QTY_PER_LINE).optional(),
      quantity: z.number().int().min(1).max(MAX_QTY_PER_LINE).optional()
    }).refine(data => data.qty !== undefined || data.quantity !== undefined, {
      message: 'Quantity must be at least 1'
    }).transform(data => ({
      productId: data.productId,
      qty: data.qty ?? data.quantity
    }))
  ).min(1, 'Cart items cannot be empty')
   .max(MAX_ORDER_LINES, `An order can contain at most ${MAX_ORDER_LINES} different items`),
  paymentMethod: z.string().max(60).optional().default('demo_card'),
  shippingAddress: z.object({
    fullName: z.string().min(2, 'Full name is required').max(100),
    street: z.string().max(200).optional(),
    addressLine1: z.string().max(200).optional(),
    city: z.string().min(2, 'City is required').max(100),
    state: z.string().min(2, 'State is required').max(100),
    postalCode: z.string().min(4, 'Postal code is required').max(12),
    country: z.string().optional().default('India'),
    phone: z.string().max(20).optional().default('+91 9876543210')
  }).transform(data => ({
    ...data,
    street: data.street || data.addressLine1 || 'Main Street'
  }))
});

export const updateStatusSchema = z.object({
  subOrderId: z.string().min(1, 'subOrderId is required'),
  status: z.enum(['confirmed', 'packed', 'shipped', 'delivered', 'cancelled']),
  trackingNumber: z.string().max(80).optional(),
  carrier: z.string().max(60).optional()
});

export const createReturnSchema = z.object({
  orderId: z.string().regex(/^[a-f0-9]{24}$/i),
  subOrderId: z.string().regex(/^[a-f0-9]{24}$/i),
  reason: z.string().min(5, 'Please describe the reason (min 5 characters)').max(500),
  items: z.array(z.object({ productId: z.string().min(1), qty: z.number().int().min(1).max(MAX_QTY_PER_LINE) })).min(1).max(MAX_ORDER_LINES)
});

export const decideReturnSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  note: z.string().max(500).optional().default('')
});

export const disputeSchema = z.object({
  reason: z.string().min(5, 'Please explain why you are disputing (min 5 characters)').max(500)
});

export const resolveDisputeSchema = z.object({
  decision: z.enum(['refund', 'reject']),
  note: z.string().max(500).optional().default(''),
  amount: z.number().int().min(1).optional()
});

export function validateBody(schema) {
  return (req, res, next) => {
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
