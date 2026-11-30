import crypto from 'node:crypto';
import { forbidden } from './errors.js';
import { getSecret } from './secrets.js';

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function requireInternalKey(req, res, next) {
  const incomingKey = req.headers['x-internal-key'];
  const expectedKey = getSecret('INTERNAL_API_KEY');

  if (!incomingKey || typeof incomingKey !== 'string' || !safeEqual(incomingKey, expectedKey)) {
    return next(forbidden('Internal access only: invalid or missing x-internal-key', 'INTERNAL_ACCESS_REQUIRED'));
  }

  next();
}
