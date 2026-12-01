import mongoose from 'mongoose';
import { Product } from '../models/Product.js';
import { Review } from '../models/Review.js';
import { notFound, forbidden, conflict, badRequest, internalRequest, logger, parsePagination } from '@marketplace/shared';

const VENDOR_URL = process.env.VENDOR_URL || 'http://127.0.0.1:4002';
const AUTH_URL = process.env.AUTH_URL || 'http://127.0.0.1:4001';
const ORDERS_URL = process.env.ORDERS_URL || 'http://127.0.0.1:4004';

/**
 * Escapes regex metacharacters in user search input so queries like "c++" or "(sale)"
 * match literally instead of throwing a RegExp SyntaxError.
 */
export function buildSearchRegex(search) {
  if (!search || typeof search !== 'string') return null;
  const trimmed = search.trim();
  if (!trimmed) return null;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(escaped, 'i');
}

async function getVendorByUserId(userId, correlationId) {
  try {
    const res = await internalRequest(`${VENDOR_URL}/internal/vendors/by-user/${userId}`, {
      method: 'GET',
      correlationId
    });
    return res.data;
  } catch (err) {
    if (err.statusCode === 404) return null;
    throw err;
  }
}

export async function getPublicProducts({
  search,
  category,
  vendorId,
  inStock,
  page = 1,
  limit = 12,
  sort = '-createdAt'
}) {
  // CRITICAL Rule R7: Public catalogue only returns status: active AND vendorStatus: verified
  const query = {
    status: 'active',
    vendorStatus: 'verified'
  };

  if (category) {
    query.category = category;
  }

  if (vendorId) {
    query.vendorId = vendorId;
  }

  if (inStock === 'true' || inStock === true) {
    query.stock = { $gt: 0 };
  }

  const regex = buildSearchRegex(search);
  if (regex) {
    query.$or = [{ title: regex }, { description: regex }];
  }

  const sortOption = {};
  if (sort === 'price_asc') sortOption.price = 1;
  else if (sort === 'price_desc') sortOption.price = -1;
  else if (sort === 'rating_desc') {
    sortOption.ratingAvg = -1;
    sortOption.reviewCount = -1;
  } else if (sort === 'title') sortOption.title = 1;
  else sortOption.createdAt = -1;

  const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit }, { defaultLimit: 12 });
  const [products, total] = await Promise.all([
    Product.find(query).sort(sortOption).skip(skip).limit(safeLimit),
    Product.countDocuments(query)
  ]);

  return {
    products: products.map(p => p.toJSON()),
    page: safePage,
    limit: safeLimit,
    total
  };
}

export async function getProductById(id, requestingUserId = null, correlationId = null) {
  const product = await Product.findById(id);
  if (!product) {
    throw notFound('Product not found', 'PRODUCT_NOT_FOUND');
  }

  // Check if publicly visible
  if (product.status === 'active' && product.vendorStatus === 'verified') {
    return product.toJSON();
  }

  // If not publicly visible, check if requesting user is the vendor owner
  if (requestingUserId) {
    const vendor = await getVendorByUserId(requestingUserId, correlationId);
    if (vendor && vendor.id === product.vendorId.toString()) {
      return product.toJSON();
    }
  }

  throw notFound('Product not found or not active', 'PRODUCT_NOT_FOUND');
}

export async function getCategories() {
  const categories = await Product.aggregate([
    {
      $match: {
        status: 'active',
        vendorStatus: 'verified'
      }
    },
    {
      $group: {
        _id: '$category',
        count: { $sum: 1 }
      }
    },
    {
      $project: {
        _id: 0,
        category: '$_id',
        count: 1
      }
    },
    {
      $sort: { count: -1 }
    }
  ]);

  return categories;
}

export async function getVendorProducts(userId, { search, status, page = 1, limit = 12 }, correlationId) {
  const vendor = await getVendorByUserId(userId, correlationId);
  const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit }, { defaultLimit: 12 });
  if (!vendor) {
    return {
      products: [],
      page: safePage,
      limit: safeLimit,
      total: 0
    };
  }

  const query = { vendorId: vendor.id };
  if (status) {
    query.status = status;
  }
  const regex = buildSearchRegex(search);
  if (regex) {
    query.$or = [{ title: regex }, { description: regex }];
  }

  const [products, total] = await Promise.all([
    Product.find(query).sort({ createdAt: -1 }).skip(skip).limit(safeLimit),
    Product.countDocuments(query)
  ]);

  return {
    products: products.map(p => p.toJSON()),
    page: safePage,
    limit: safeLimit,
    total
  };
}

export async function createProduct(userId, data, correlationId) {
  const vendor = await getVendorByUserId(userId, correlationId);
  if (!vendor) {
    throw badRequest('Please complete vendor onboarding before creating products', [], 'VENDOR_NOT_FOUND');
  }

  // Unverified vendor rule: forced draft, active rejected with 403
  let finalStatus = data.status || 'draft';
  if (vendor.status !== 'verified') {
    if (finalStatus === 'active') {
      throw forbidden('Unverified vendor cannot publish active products. Status must be draft.', 'VENDOR_NOT_VERIFIED');
    }
    finalStatus = 'draft';
  }

  const product = await Product.create({
    vendorId: vendor.id,
    storeName: vendor.storeName,
    vendorStatus: vendor.status,
    title: data.title,
    description: data.description,
    price: data.price,
    category: data.category,
    stock: data.stock,
    imageUrl: data.imageUrl,
    status: finalStatus
  });

  return product.toJSON();
}

export async function updateProduct(userId, productId, data, correlationId) {
  const vendor = await getVendorByUserId(userId, correlationId);
  if (!vendor) {
    throw forbidden('Vendor profile required', 'VENDOR_NOT_FOUND');
  }

  const product = await Product.findById(productId);
  if (!product) {
    throw notFound('Product not found', 'PRODUCT_NOT_FOUND');
  }

  // Ownership check
  if (product.vendorId.toString() !== vendor.id) {
    throw forbidden('Cannot modify products owned by another vendor', 'FORBIDDEN');
  }

  if (data.status === 'active' && vendor.status !== 'verified') {
    throw forbidden('Unverified vendor cannot publish active products', 'VENDOR_NOT_VERIFIED');
  }

  if (data.title !== undefined) product.title = data.title;
  if (data.description !== undefined) product.description = data.description;
  if (data.price !== undefined) product.price = data.price;
  if (data.category !== undefined) product.category = data.category;
  if (data.stock !== undefined) product.stock = data.stock;
  if (data.imageUrl !== undefined) product.imageUrl = data.imageUrl;
  if (data.status !== undefined) product.status = data.status;

  await product.save();
  return product.toJSON();
}

export async function deleteProduct(userId, productId, correlationId) {
  const vendor = await getVendorByUserId(userId, correlationId);
  if (!vendor) {
    throw forbidden('Vendor profile required', 'VENDOR_NOT_FOUND');
  }

  const product = await Product.findById(productId);
  if (!product) {
    throw notFound('Product not found', 'PRODUCT_NOT_FOUND');
  }

  if (product.vendorId.toString() !== vendor.id) {
    throw forbidden('Cannot delete products owned by another vendor', 'FORBIDDEN');
  }

  await Product.deleteOne({ _id: productId });
  return { message: 'Product deleted successfully' };
}

export async function reserveStock(items, correlationId) {
  const reserved = [];

  for (const item of items) {
    // Atomic conditional decrement: stock must be >= requested qty and product active
    const updated = await Product.findOneAndUpdate(
      {
        _id: item.productId,
        status: 'active',
        vendorStatus: 'verified',
        stock: { $gte: item.qty }
      },
      {
        $inc: { stock: -item.qty }
      },
      { new: true }
    );

    if (!updated) {
      // Roll back all already-reserved items in this transaction
      for (const r of reserved) {
        await Product.updateOne(
          { _id: r.productId },
          { $inc: { stock: r.qty } }
        );
      }
      throw conflict(
        `Insufficient stock or product inactive for productId: ${item.productId}`,
        'STOCK_UNAVAILABLE',
        [{ productId: item.productId, requestedQty: item.qty }]
      );
    }

    reserved.push({
      productId: updated._id.toString(),
      title: updated.title,
      unitPrice: updated.price, // Trusted server-side price in paise
      vendorId: updated.vendorId.toString(),
      storeName: updated.storeName,
      qty: item.qty,
      lineTotal: updated.price * item.qty
    });
  }

  return reserved;
}

export async function releaseStock(items, correlationId) {
  for (const item of items) {
    await Product.updateOne(
      { _id: item.productId },
      { $inc: { stock: item.qty } }
    );
  }

  return { message: 'Stock released successfully', count: items.length };
}

export async function syncVendorStatus(vendorId, { status, storeName }, correlationId) {
  const updateFields = { vendorStatus: status };
  if (storeName) {
    updateFields.storeName = storeName;
  }

  const result = await Product.updateMany(
    { vendorId },
    { $set: updateFields }
  );

  return { updatedCount: result.modifiedCount };
}

/** Product counts. Pass a vendorId to scope them to one store (vendor dashboard); omit for platform-wide (admin). */
export async function getStats(vendorId = null) {
  const scope = vendorId ? { vendorId } : {};
  const [totalProducts, activeProducts, draftProducts, outOfStockProducts, categories] = await Promise.all([
    Product.countDocuments(scope),
    Product.countDocuments({ ...scope, status: 'active' }),
    Product.countDocuments({ ...scope, status: 'draft' }),
    Product.countDocuments({ ...scope, stock: 0 }),
    Product.distinct('category', scope)
  ]);

  return {
    totalProducts,
    activeProducts,
    draftProducts,
    outOfStockProducts,
    categoriesCount: categories.length
  };
}

/* ---------------------------------------------------------------------------
 * Product Reviews (MongoDB-backed)
 * ------------------------------------------------------------------------- */
async function resolveCustomerName(userId, fallbackEmail, correlationId) {
  try {
    const res = await internalRequest(`${AUTH_URL}/internal/users/${userId}`, { correlationId });
    if (res?.data?.name) return res.data.name;
  } catch (err) {
    logger.debug({ err: err.message, userId }, '[Catalogue] fallback customer name for review');
  }
  if (fallbackEmail && typeof fallbackEmail === 'string') {
    return fallbackEmail.split('@')[0];
  }
  return 'Verified Customer';
}

async function checkVerifiedPurchase(customerId, productId, correlationId) {
  try {
    const res = await internalRequest(
      `${ORDERS_URL}/internal/orders/has-purchased?customerId=${encodeURIComponent(customerId)}&productId=${encodeURIComponent(productId)}`,
      { correlationId }
    );
    return Boolean(res?.data?.purchased);
  } catch (err) {
    logger.debug({ err: err.message, customerId, productId }, '[Catalogue] skipped verifiedPurchase lookup');
    return false;
  }
}

export async function buildRatingSummary(productId) {
  const objectId = new mongoose.Types.ObjectId(productId);
  const rows = await Review.aggregate([
    { $match: { productId: objectId } },
    { $group: { _id: '$rating', count: { $sum: 1 } } }
  ]);

  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let count = 0;
  let weightedSum = 0;
  for (const r of rows) {
    if (r._id >= 1 && r._id <= 5) {
      distribution[r._id] = r.count;
      count += r.count;
      weightedSum += r._id * r.count;
    }
  }
  const average = count > 0 ? Math.round((weightedSum / count) * 10) / 10 : 0;
  return { average, count, distribution };
}

export async function recomputeProductRating(productId) {
  const summary = await buildRatingSummary(productId);
  await Product.updateOne({ _id: productId }, { $set: { ratingAvg: summary.average, reviewCount: summary.count } });
  return summary;
}

export async function getProductReviews(productId, { page = 1, limit = 20 } = {}) {
  const product = await Product.findById(productId);
  if (!product || product.status !== 'active' || product.vendorStatus !== 'verified') {
    throw notFound('Product not found or not active', 'PRODUCT_NOT_FOUND');
  }

  const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit }, { defaultLimit: 20 });
  const [reviews, total, summary] = await Promise.all([
    Review.find({ productId }).sort({ createdAt: -1 }).skip(skip).limit(safeLimit),
    Review.countDocuments({ productId }),
    buildRatingSummary(productId)
  ]);

  return {
    reviews: reviews.map((r) => r.toJSON()),
    summary,
    page: safePage,
    limit: safeLimit,
    total
  };
}

export async function upsertProductReview(userId, productId, { rating, title = '', comment }, correlationId, fallbackEmail = null) {
  const product = await Product.findById(productId);
  if (!product || product.status !== 'active' || product.vendorStatus !== 'verified') {
    throw notFound('Product not found or not active', 'PRODUCT_NOT_FOUND');
  }

  const [userName, verifiedPurchase] = await Promise.all([
    resolveCustomerName(userId, fallbackEmail, correlationId),
    checkVerifiedPurchase(userId, productId, correlationId)
  ]);

  const review = await Review.findOneAndUpdate(
    { productId, userId },
    { $set: { userName, rating, title, comment, verifiedPurchase } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  const summary = await recomputeProductRating(productId);
  return { review: review.toJSON(), summary };
}

export async function deleteMyReview(userId, productId) {
  const deleted = await Review.findOneAndDelete({ productId, userId });
  if (!deleted) {
    throw notFound('Review not found', 'REVIEW_NOT_FOUND');
  }
  const summary = await recomputeProductRating(productId);
  return { message: 'Review removed', summary };
}
