import crypto from 'node:crypto';
import { getSecret } from './secrets.js';

/**
 * Only the API gateway authenticates users (it verifies the JWT). It then tells the services who the
 * caller is through x-user-id / x-user-role / x-user-email headers.
 *
 * Without a check, anyone who can reach a service port directly could just send those headers and be an
 * admin. So the gateway also sends `x-gateway-token`, a value only it and the services can compute.
 * `trustGatewayHeaders` removes the identity headers from every request that lacks a valid token, which
 * protects ALL code that later reads them (extractUserFromHeaders and direct req.headers reads).
 *
 * The token is derived from INTERNAL_API_KEY but is a DIFFERENT value, so a proxied request can never be
 * mistaken for a service-to-service call to /internal/*.
 */
const IDENTITY_HEADERS = ['x-user-id', 'x-user-role', 'x-user-email'];

export function gatewayToken() {
  return crypto.createHash('sha256').update(`gateway:${getSecret('INTERNAL_API_KEY')}`).digest('hex');
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function isFromGateway(req) {
  const given = req.headers?.['x-gateway-token'];
  return typeof given === 'string' && safeEqual(given, gatewayToken());
}

export function trustGatewayHeaders(req, res, next) {
  if (!isFromGateway(req)) {
    for (const h of IDENTITY_HEADERS) delete req.headers[h];
  }
  delete req.headers['x-gateway-token'];
  next();
}

export const GATEWAY_IDENTITY_HEADERS = IDENTITY_HEADERS;
