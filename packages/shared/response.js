/**
 * Sends a standardised success response: { data: ... }
 *
 * @param {import('express').Response} res
 * @param {*}      data       - Payload to return under the `data` key
 * @param {number} statusCode - HTTP status (default 200)
 * @param {Object} headers    - Extra response headers (e.g. Idempotent-Replay)
 */
export function sendSuccess(res, data, statusCode = 200, headers = {}) {
  Object.entries(headers).forEach(([k, v]) => res.setHeader(k, v));
  return res.status(statusCode).json({
    data
  });
}

/**
 * Sends a paginated list response: { data: [...], page, limit, total }
 *
 * @param {import('express').Response} res
 * @param {Array}  data  - Array of items for this page
 * @param {number} page  - Current page number
 * @param {number} limit - Items per page
 * @param {number} total - Total matching records across all pages
 */
export function sendPaginated(res, data, page = 1, limit = 10, total = 0, statusCode = 200, headers = {}) {
  Object.entries(headers).forEach(([k, v]) => res.setHeader(k, v));
  return res.status(statusCode).json({
    data,
    page: Number(page),
    limit: Number(limit),
    total: Number(total)
  });
}

/**
 * Normalizes pagination inputs so non-numeric, zero, negative, or oversized
 * query values cannot produce negative skips or unbounded queries.
 *
 * @param {Object} [params]
 * @param {number|string} [params.page=1]
 * @param {number|string} [params.limit]
 * @param {Object} [options]
 * @param {number} [options.defaultLimit=10]
 * @param {number} [options.maxLimit=100]
 * @returns {{ page: number, limit: number, skip: number }}
 */
export function parsePagination(params = {}, { defaultLimit = 10, maxLimit = 100 } = {}) {
  const rawPage = Number.parseInt(params?.page, 10);
  const rawLimit = Number.parseInt(params?.limit, 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, maxLimit) : defaultLimit;
  return { page, limit, skip: (page - 1) * limit };
}
