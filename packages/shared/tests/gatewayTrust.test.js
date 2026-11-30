import { describe, test, expect, vi, afterEach } from 'vitest';
import {
  trustGatewayHeaders,
  gatewayToken,
  isFromGateway,
  requireInternalKey,
  getSecret,
  assertRequiredSecrets
} from '../index.js';

const adminHeaders = { 'x-user-id': '1', 'x-user-role': 'admin', 'x-user-email': 'a@b.c' };

describe('trustGatewayHeaders', () => {
  test('removes spoofed identity headers when no gateway token is sent', () => {
    const req = { headers: { ...adminHeaders } };
    const next = vi.fn();
    trustGatewayHeaders(req, {}, next);
    expect(req.headers['x-user-id']).toBeUndefined();
    expect(req.headers['x-user-role']).toBeUndefined();
    expect(req.headers['x-user-email']).toBeUndefined();
    expect(next).toHaveBeenCalledOnce();
  });

  test('removes identity headers when the token is wrong (even the internal key itself)', () => {
    for (const bad of ['nope', process.env.INTERNAL_API_KEY, gatewayToken().slice(0, -1)]) {
      const req = { headers: { ...adminHeaders, 'x-gateway-token': bad } };
      trustGatewayHeaders(req, {}, vi.fn());
      expect(req.headers['x-user-role']).toBeUndefined();
    }
  });

  test('keeps identity headers when the valid gateway token is present, and never leaks the token downstream', () => {
    const req = { headers: { ...adminHeaders, 'x-gateway-token': gatewayToken() } };
    trustGatewayHeaders(req, {}, vi.fn());
    expect(req.headers['x-user-role']).toBe('admin');
    expect(req.headers['x-gateway-token']).toBeUndefined();
  });

  test('gateway token is NOT the internal key, so proxied traffic cannot pass requireInternalKey', () => {
    expect(gatewayToken()).not.toBe(process.env.INTERNAL_API_KEY);
    const next = vi.fn();
    requireInternalKey({ headers: { 'x-internal-key': gatewayToken() } }, {}, next);
    expect(next.mock.calls[0][0].statusCode).toBe(403);
    expect(isFromGateway({ headers: { 'x-internal-key': process.env.INTERNAL_API_KEY } })).toBe(false);
  });
});

describe('getSecret / assertRequiredSecrets', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  test('throws when a required secret is missing or blank (no silent default)', () => {
    delete process.env.JWT_SECRET;
    expect(() => getSecret('JWT_SECRET')).toThrow(/JWT_SECRET is not set/);
    process.env.JWT_SECRET = '   ';
    expect(() => getSecret('JWT_SECRET')).toThrow(/not set/);
    expect(() => assertRequiredSecrets(['JWT_SECRET'])).toThrow();
    delete process.env.INTERNAL_API_KEY;
    expect(() => assertRequiredSecrets()).toThrow(/INTERNAL_API_KEY/);
  });

  test('rejects placeholder values in production only', () => {
    process.env.INTERNAL_API_KEY = 'change-me-internal-secret-api-key';
    process.env.NODE_ENV = 'development';
    expect(getSecret('INTERNAL_API_KEY')).toBe('change-me-internal-secret-api-key');
    process.env.NODE_ENV = 'production';
    expect(() => getSecret('INTERNAL_API_KEY')).toThrow(/placeholder/);
  });

  test('returns real secrets unchanged', () => {
    process.env.JWT_SECRET = 'a-real-secret-value-1234567890';
    expect(getSecret('JWT_SECRET')).toBe('a-real-secret-value-1234567890');
  });
});
