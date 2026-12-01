// Keep in sync with PRODUCT_CATEGORIES and the limits in services/catalogue-service/src/validators/productValidator.js
export const PRODUCT_CATEGORIES = [
  'Electronics',
  'Fashion & Apparel',
  'Home & Living',
  'Handicrafts',
  'Books & Stationery',
  'Beauty & Wellness'
] as const;

export const PRODUCT_LIMITS = {
  titleMax: 120,
  descriptionMax: 2000,
  imageUrlMax: 500,
  maxPriceRupees: 10_000_000, // ₹1 crore
  maxStock: 100_000
} as const;

export const FALLBACK_PRODUCT_IMAGE =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#f5efe7"/><text x="40" y="46" font-size="11" text-anchor="middle" fill="#a8a29e" font-family="sans-serif">no image</text></svg>'
  );
