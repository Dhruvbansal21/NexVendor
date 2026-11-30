import { badRequest } from './errors.js';

/**
 * Blocks NoSQL operator injection through the query string.
 *
 * Express parses `?status[$ne]=x` into `{ status: { $ne: 'x' } }`. If a service then
 * writes `Model.find({ status: req.query.status })`, the attacker's operator reaches MongoDB.
 * No endpoint in this system needs nested or repeated query params, so we accept only plain
 * strings and reject everything else with a 400 before any controller runs.
 */
export function findUnsafeQueryParam(query) {
  for (const [key, value] of Object.entries(query || {})) {
    if (key.startsWith('$')) return key;
    if (typeof value !== 'string') return key; // object (operator) or array (repeated param)
  }
  return null;
}

export function rejectOperatorQuery(req, res, next) {
  const bad = findUnsafeQueryParam(req.query);
  if (bad) {
    return next(
      badRequest(`Query parameter "${bad}" must be a plain value`, [{ path: bad }], 'INVALID_QUERY')
    );
  }
  next();
}
