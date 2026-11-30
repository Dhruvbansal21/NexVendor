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
