import { describe, test, expect, vi } from 'vitest';
import {
  AppError,
  badRequest,
  conflict,
  errorHandler,
  extractUserFromHeaders,
  requireRole,
  requireInternalKey,
  parsePagination
} from '../index.js';

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
  return res;
}

describe('parsePagination', () => {
  test('uses defaults when omitted or invalid', () => {
    expect(parsePagination()).toEqual({ page: 1, limit: 10, skip: 0 });
    expect(parsePagination({ page: 'abc', limit: 'xyz' }, { defaultLimit: 12 })).toEqual({
      page: 1,
      limit: 12,
      skip: 0
    });
  });

  test('clamps non-positive page/limit and enforces maxLimit', () => {
    expect(parsePagination({ page: 0, limit: -5 })).toEqual({ page: 1, limit: 10, skip: 0 });
    expect(parsePagination({ page: -3, limit: 500 }, { maxLimit: 50 })).toEqual({
      page: 1,
      limit: 50,
      skip: 0
    });
  });

  test('computes skip accurately for valid positive inputs', () => {
    expect(parsePagination({ page: '3', limit: '25' })).toEqual({ page: 3, limit: 25, skip: 50 });
  });
});

describe('errorHandler', () => {
  const baseReq = { correlationId: 'corr-123', originalUrl: '/api/test', method: 'GET' };

  test('formats AppError cleanly', () => {
    const res = createMockRes();
    errorHandler(badRequest('Bad input', [{ path: 'email', message: 'Invalid' }], 'INVALID_INPUT'), baseReq, res, () => {});
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      error: {
        code: 'INVALID_INPUT',
        message: 'Bad input',
        details: [{ path: 'email', message: 'Invalid' }],
        correlationId: 'corr-123'
      }
    });
  });

  test('maps Mongoose CastError to 400 INVALID_ID instead of 500', () => {
    const res = createMockRes();
    const castErr = Object.assign(new Error('Cast to ObjectId failed'), {
      name: 'CastError',
      path: '_id',
      value: 'not-an-object-id'
    });
    errorHandler(castErr, baseReq, res, () => {});
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('INVALID_ID');
    expect(res.body.error.details).toEqual([{ path: '_id', value: 'not-an-object-id' }]);
  });

  test('maps Mongo duplicate key error 11000 to 409 DUPLICATE_KEY', () => {
    const res = createMockRes();
    const dupErr = Object.assign(new Error('E11000'), { code: 11000, keyValue: { email: 'a@b.com' } });
    errorHandler(dupErr, baseReq, res, () => {});
    expect(res.statusCode).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_KEY');
    expect(res.body.error.details).toEqual([{ field: 'email', value: 'a@b.com' }]);
  });

  test('maps unexpected errors to 500 without leaking raw message', () => {
    const res = createMockRes();
    errorHandler(new Error('DB connection dropped'), baseReq, res, () => {});
    expect(res.statusCode).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(res.body.error.message).toBe('An unexpected error occurred');
  });

  test('preserves AppError conflict status', () => {
    const res = createMockRes();
    errorHandler(conflict('Already exists', 'EXISTS'), baseReq, res, () => {});
    expect(res.statusCode).toBe(409);
    expect(new AppError('x')).toBeInstanceOf(Error);
  });
});

describe('extractUserFromHeaders & requireRole', () => {
  test('populates req.user only when both id and role headers exist', () => {
    const req = { headers: { 'x-user-id': 'u1', 'x-user-role': 'vendor', 'x-user-email': 'v@test.com' } };
    const next = vi.fn();
    extractUserFromHeaders(req, {}, next);
    expect(req.user).toEqual({ id: 'u1', role: 'vendor', email: 'v@test.com' });
    expect(next).toHaveBeenCalledWith();
  });

  test('rejects unauthenticated requests with 401 and wrong role with 403', () => {
    const unauthNext = vi.fn();
    requireRole('admin')({}, {}, unauthNext);
    expect(unauthNext.mock.calls[0][0].statusCode).toBe(401);

    const forbiddenNext = vi.fn();
    requireRole('admin')({ user: { id: 'u1', role: 'customer' } }, {}, forbiddenNext);
    expect(forbiddenNext.mock.calls[0][0].statusCode).toBe(403);

    const okNext = vi.fn();
    requireRole('vendor', 'admin')({ user: { id: 'u1', role: 'vendor' } }, {}, okNext);
    expect(okNext).toHaveBeenCalledWith();
  });
});

describe('requireInternalKey', () => {
  test('blocks missing or wrong key and allows valid key', () => {
    const badNext = vi.fn();
    requireInternalKey({ headers: { 'x-internal-key': 'wrong' } }, {}, badNext);
    expect(badNext.mock.calls[0][0].statusCode).toBe(403);

    const expected = process.env.INTERNAL_API_KEY || 'change-me-internal-secret-api-key';
    const goodNext = vi.fn();
    requireInternalKey({ headers: { 'x-internal-key': expected } }, {}, goodNext);
    expect(goodNext).toHaveBeenCalledWith();
  });
});
