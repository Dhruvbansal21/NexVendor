import * as catalogueService from '../services/catalogueService.js';
import { checkStock } from '../services/reservationService.js';
import { sendSuccess, sendPaginated, unauthorized, badRequest } from '@marketplace/shared';

export async function handleGetProducts(req, res, next) {
  try {
    const result = await catalogueService.getPublicProducts(req.query);
    return sendPaginated(res, result.products, result.page, result.limit, result.total, 200);
  } catch (err) {
    next(err);
  }
}

export async function handleGetProductById(req, res, next) {
  try {
    const userId = req.headers['x-user-id'];
    const product = await catalogueService.getProductById(req.params.id, userId, req.correlationId);
    return sendSuccess(res, product, 200);
  } catch (err) {
    next(err);
  }
}

export async function handleGetCategories(req, res, next) {
  try {
    const categories = await catalogueService.getCategories();
    return sendSuccess(res, categories, 200);
  } catch (err) {
    next(err);
  }
}

export async function handleGetMyProducts(req, res, next) {
  try {
    const userId = req.headers['x-user-id'];
    if (!userId) {
      return next(unauthorized('Vendor user id required', 'UNAUTHORIZED'));
    }
    const result = await catalogueService.getVendorProducts(userId, req.query, req.correlationId);
    return sendPaginated(res, result.products, result.page, result.limit, result.total, 200);
  } catch (err) {
    next(err);
  }
}

export async function handleCreateProduct(req, res, next) {
  try {
    const userId = req.headers['x-user-id'];
    if (!userId) {
      return next(unauthorized('Vendor user id required', 'UNAUTHORIZED'));
    }
    const product = await catalogueService.createProduct(userId, req.body, req.correlationId);
    return sendSuccess(res, product, 201);
  } catch (err) {
    next(err);
  }
}

export async function handleUpdateProduct(req, res, next) {
  try {
    const userId = req.headers['x-user-id'];
    if (!userId) {
      return next(unauthorized('Vendor user id required', 'UNAUTHORIZED'));
    }
    const product = await catalogueService.updateProduct(userId, req.params.id, req.body, req.correlationId);
    return sendSuccess(res, product, 200);
  } catch (err) {
    next(err);
  }
}

export async function handleDeleteProduct(req, res, next) {
  try {
    const userId = req.headers['x-user-id'];
    if (!userId) {
      return next(unauthorized('Vendor user id required', 'UNAUTHORIZED'));
    }
    const result = await catalogueService.deleteProduct(userId, req.params.id, req.correlationId);
    return sendSuccess(res, result, 200);
  } catch (err) {
    next(err);
  }
}

export async function handleReserveStock(req, res, next) {
  try {
    const reserved = await catalogueService.reserveStock(req.body.items, req.correlationId);
    return sendSuccess(res, reserved, 200);
  } catch (err) {
    next(err);
  }
}

export async function handleReleaseStock(req, res, next) {
  try {
    const result = await catalogueService.releaseStock(req.body.items, req.correlationId);
    return sendSuccess(res, result, 200);
  } catch (err) {
    next(err);
  }
}

export async function handleSyncVendorStatus(req, res, next) {
  try {
    const result = await catalogueService.syncVendorStatus(req.params.id, req.body, req.correlationId);
    return sendSuccess(res, result, 200);
  } catch (err) {
    next(err);
  }
}

export async function handleInternalStats(req, res, next) {
  try {
    const { vendorId } = req.query;
    if (vendorId !== undefined && !/^[a-f0-9]{24}$/i.test(vendorId)) {
      return next(badRequest('vendorId must be a 24-character id', [], 'INVALID_ID'));
    }
    const stats = await catalogueService.getStats(vendorId);
    return sendSuccess(res, stats, 200);
  } catch (err) {
    next(err);
  }
}

export async function handleCheckStock(req, res, next) {
  try {
    return sendSuccess(res, await checkStock(req.body.items), 200);
  } catch (err) {
    next(err);
  }
}

export async function handleGetProductReviews(req, res, next) {
  try {
    const result = await catalogueService.getProductReviews(req.params.id, req.query);
    return res.status(200).json({
      data: result.reviews,
      summary: result.summary,
      page: result.page,
      limit: result.limit,
      total: result.total
    });
  } catch (err) {
    next(err);
  }
}

export async function handleUpsertProductReview(req, res, next) {
  try {
    const userId = req.headers['x-user-id'];
    if (!userId) {
      return next(unauthorized('Customer authentication required', 'UNAUTHORIZED'));
    }
    const result = await catalogueService.upsertProductReview(
      userId,
      req.params.id,
      req.body,
      req.correlationId,
      req.headers['x-user-email']
    );
    return sendSuccess(res, result, 200);
  } catch (err) {
    next(err);
  }
}

export async function handleDeleteMyReview(req, res, next) {
  try {
    const userId = req.headers['x-user-id'];
    if (!userId) {
      return next(unauthorized('Customer authentication required', 'UNAUTHORIZED'));
    }
    const result = await catalogueService.deleteMyReview(userId, req.params.id);
    return sendSuccess(res, result, 200);
  } catch (err) {
    next(err);
  }
}
