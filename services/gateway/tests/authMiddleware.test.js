import { describe, test, expect, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { authenticateGateway, authorizeRole } from '../src/middleware/auth.js';

const SECRET = process.env.JWT_SECRET || 'change-me-dev-only-secret-key-32chars-min';

describe('authenticateGateway', () => {
  test('strips spoofed internal and user headers even on unauthenticated requests', () => {
    const req = {
      headers: {
        'x-internal-key': 'spoofed',
        'x-user-id': 'admin-id',
        'x-user-role': 'admin',
        'x-user-email': 'admin@evil.test'
      }
    };
    const next = vi.fn();
    authenticateGateway({ required: false })(req, {}, next);

    expect(req.headers['x-internal-key']).toBeUndefined();
    expect(req.headers['x-user-id']).toBeUndefined();
    expect(req.headers['x-user-role']).toBeUndefined();
    expect(req.headers['x-user-email']).toBeUndefined();
    expect(next).toHaveBeenCalledWith();
  });

  test('rejects missing or invalid bearer token when required', () => {
    const missingNext = vi.fn();
    authenticateGateway({ required: true })({ headers: {} }, {}, missingNext);
    expect(missingNext.mock.calls[0][0].statusCode).toBe(401);

    const invalidNext = vi.fn();
    authenticateGateway({ required: true })({ headers: { authorization: 'Bearer not.a.jwt' } }, {}, invalidNext);
    expect(invalidNext.mock.calls[0][0].statusCode).toBe(401);
    expect(invalidNext.mock.calls[0][0].code).toBe('INVALID_TOKEN');
  });

  test('sets req.user to null for invalid token when optional', () => {
    const req = { headers: { authorization: 'Bearer invalid' } };
    const next = vi.fn();
    authenticateGateway({ required: false })(req, {}, next);
    expect(req.user).toBeNull();
    expect(next).toHaveBeenCalledWith();
  });

  test('decodes valid JWT into req.user', () => {
    const token = jwt.sign({ id: 'u-123', email: 'buyer@test.com', role: 'customer' }, SECRET, { expiresIn: '1h' });
    const req = { headers: { authorization: `Bearer ${token}` } };
    const next = vi.fn();
    authenticateGateway({ required: true })(req, {}, next);

    expect(req.user).toEqual({ id: 'u-123', email: 'buyer@test.com', role: 'customer' });
    expect(next).toHaveBeenCalledWith();
  });
});

describe('authorizeRole', () => {
  test('enforces authentication and role membership', () => {
    const unauth = vi.fn();
    authorizeRole('admin')({}, {}, unauth);
    expect(unauth.mock.calls[0][0].statusCode).toBe(401);

    const forbidden = vi.fn();
    authorizeRole('admin')({ user: { id: 'u1', role: 'vendor' } }, {}, forbidden);
    expect(forbidden.mock.calls[0][0].statusCode).toBe(403);

    const allowed = vi.fn();
    authorizeRole('vendor', 'admin')({ user: { id: 'u1', role: 'vendor' } }, {}, allowed);
    expect(allowed).toHaveBeenCalledWith();
  });
});
