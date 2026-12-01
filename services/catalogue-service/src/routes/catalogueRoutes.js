import { Router } from 'express';
import {
  handleGetProducts,
  handleGetProductById,
  handleGetCategories,
  handleGetMyProducts,
  handleCreateProduct,
  handleUpdateProduct,
  handleDeleteProduct,
  handleGetProductReviews,
  handleUpsertProductReview,
  handleDeleteMyReview
} from '../controllers/catalogueController.js';
import {
  createProductSchema,
  updateProductSchema,
  upsertReviewSchema,
  validateBody
} from '../validators/productValidator.js';
import { extractUserFromHeaders, requireRole } from '@marketplace/shared';

export const catalogueRouter = Router();

catalogueRouter.use(extractUserFromHeaders);

// Specific & Vendor-protected routes must be registered before wildcard /:id
catalogueRouter.get('/my-products', requireRole('vendor'), handleGetMyProducts);
catalogueRouter.get('/categories', handleGetCategories);
catalogueRouter.get('/products', handleGetProducts);
catalogueRouter.get('/products/:id/reviews', handleGetProductReviews);
catalogueRouter.post('/products/:id/reviews', requireRole('customer'), validateBody(upsertReviewSchema), handleUpsertProductReview);
catalogueRouter.delete('/products/:id/reviews/mine', requireRole('customer'), handleDeleteMyReview);
catalogueRouter.get('/products/:id', handleGetProductById);
catalogueRouter.get('/:id', handleGetProductById);
catalogueRouter.get('/', handleGetProducts);

catalogueRouter.post('/products', requireRole('vendor'), validateBody(createProductSchema), handleCreateProduct);
catalogueRouter.post('/', requireRole('vendor'), validateBody(createProductSchema), handleCreateProduct);
catalogueRouter.patch('/products/:id', requireRole('vendor'), validateBody(updateProductSchema), handleUpdateProduct);
catalogueRouter.patch('/:id', requireRole('vendor'), validateBody(updateProductSchema), handleUpdateProduct);
catalogueRouter.delete('/products/:id', requireRole('vendor'), handleDeleteProduct);
catalogueRouter.delete('/:id', requireRole('vendor'), handleDeleteProduct);
