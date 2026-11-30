import { describe, test, expect, vi } from 'vitest';
import qs from 'qs';
import { findUnsafeQueryParam, rejectOperatorQuery } from '../index.js';

// Express parses query strings with `qs`, so this is exactly what a controller would receive.
const parse = (s) => qs.parse(s);

describe('findUnsafeQueryParam', () => {
  test('accepts plain string values and empty queries', () => {
    expect(findUnsafeQueryParam(parse('status=delivered&page=2&search=red%20shirt'))).toBeNull();
    expect(findUnsafeQueryParam({})).toBeNull();
    expect(findUnsafeQueryParam(undefined)).toBeNull();
  });

  test('flags a Mongo operator object (?status[$ne]=x)', () => {
    expect(findUnsafeQueryParam(parse('status[$ne]=delivered'))).toBe('status');
  });

  test('flags nested operators and top-level $ keys', () => {
    expect(findUnsafeQueryParam(parse('vendorId[$gt]='))).toBe('vendorId');
    expect(findUnsafeQueryParam({ $where: '1' })).toBe('$where');
  });

  test('flags repeated parameters (arrays)', () => {
    expect(findUnsafeQueryParam(parse('status=a&status=b'))).toBe('status');
  });
});

describe('rejectOperatorQuery middleware', () => {
  test('passes clean queries through', () => {
    const next = vi.fn();
    rejectOperatorQuery({ query: parse('status=pending') }, {}, next);
    expect(next).toHaveBeenCalledWith();
  });

  test('responds with a 400 INVALID_QUERY error for operator injection', () => {
    const next = vi.fn();
    rejectOperatorQuery({ query: parse('status[$ne]=x') }, {}, next);
    const err = next.mock.calls[0][0];
    expect(err.statusCode).toBe(400);
    expect(err.code).toBe('INVALID_QUERY');
  });
});
