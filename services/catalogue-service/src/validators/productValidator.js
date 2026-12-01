import { z } from 'zod';
import { badRequest } from '@marketplace/shared';

// Keep in sync with PRODUCT_CATEGORIES in frontend/src/lib/productOptions.ts
export const PRODUCT_CATEGORIES = [
  'Electronics',
  'Fashion & Apparel',
  'Home & Living',
  'Handicrafts',
  'Books & Stationery',
  'Beauty & Wellness'
];
export const MAX_PRICE_PAISE = 10_000_000_00; // ₹1 crore
export const MAX_STOCK = 100_000;

const httpUrl = z
  .string()
  .trim()
  .max(500, 'Image URL must be at most 500 characters')
  .refine((u) => {
    try {
      return ['http:', 'https:'].includes(new URL(u).protocol);
    } catch {
      return false;
    }
  }, 'Image URL must be a valid http(s) link');

export const createProductSchema = z.object({
  title: z.string().trim().min(2, 'Title must be at least 2 characters').max(120, 'Title must be at most 120 characters'),
  description: z.string().trim().min(5, 'Description must be at least 5 characters').max(2000, 'Description must be at most 2000 characters'),
  price: z.number().int().min(1, 'Price must be at least 1 paise (₹0.01)').max(MAX_PRICE_PAISE, 'Price is too large'),
  category: z.enum(PRODUCT_CATEGORIES, { errorMap: () => ({ message: `Category must be one of: ${PRODUCT_CATEGORIES.join(', ')}` }) }),
  stock: z.number().int().min(0, 'Stock must be non-negative integer').max(MAX_STOCK, `Stock cannot exceed ${MAX_STOCK}`),
  imageUrl: httpUrl.optional().default('https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=800'),
  status: z.enum(['draft', 'active']).optional().default('draft')
});

export const updateProductSchema = createProductSchema.partial();

export const reserveStockSchema = z.object({
  items: z.array(
    z.object({
      productId: z.string().min(1, 'productId is required'),
      qty: z.number().int().min(1, 'Quantity must be at least 1')
    })
  ).min(1, 'At least one item is required for reservation')
});

export const releaseStockSchema = z.object({
  items: z.array(
    z.object({
      productId: z.string().min(1, 'productId is required'),
      qty: z.number().int().min(1, 'Quantity must be at least 1')
    })
  ).min(1, 'At least one item is required for release')
});

export const upsertReviewSchema = z.object({
  rating: z.number().int().min(1, 'Rating must be between 1 and 5').max(5, 'Rating must be between 1 and 5'),
  title: z.string().trim().max(120, 'Title must be at most 120 characters').optional().default(''),
  comment: z.string().trim().min(5, 'Review must be at least 5 characters').max(1000, 'Review must be at most 1000 characters')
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
