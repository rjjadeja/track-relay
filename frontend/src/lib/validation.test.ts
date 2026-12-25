import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/errors';
import { formatDuration, formatPercent, formatRelative } from './format';
import { roleCan } from './permissions';
import { serverFieldErrors } from './useForm';
import { httpsUrl, parseBatch, trackingNumber } from './validation';

describe('tracking numbers', () => {
  it.each(['SIMN0000000042', ' simn 0000 0000 42 ', 'AB-12'])('accepts %s', (value) => {
    expect(trackingNumber(value)).toBeNull();
  });
  it.each(['', 'AB1', '-ABCD', 'ABC_123', 'A'.repeat(65)])('refuses "%s"', (value) => {
    expect(trackingNumber(value)).not.toBeNull();
  });
});

describe('batch input', () => {
  it('reads references, skips blank lines and adds the chosen carrier', () => {
    expect(parseBatch('simn0000000042, ORDER-1\n\nSIMD0000000043', 'simulator')).toEqual({
      shipments: [
        { trackingNumber: 'SIMN0000000042', reference: 'ORDER-1', carrier: 'simulator' },
        { trackingNumber: 'SIMD0000000043', carrier: 'simulator' },
      ],
      errors: [],
    });
  });
  it('names the line of a mistake', () => {
    expect(parseBatch('SIMN0000000042\nx', '').errors).toMatchObject([{ line: 2 }]);
  });
  it('AC-07.2 refuses more than 100 numbers', () => {
    const lines = (count: number) =>
      Array.from({ length: count }, (_, index) => `SIMN${1000 + index}`).join('\n');
    expect(parseBatch(lines(100), '').errors).toEqual([]);
    expect(parseBatch(lines(101), '').errors).toHaveLength(1);
  });
});

describe('forms', () => {
  it('accepts only https addresses', () => {
    expect(httpsUrl('https://example.com/hook')).toBeNull();
    expect(httpsUrl('http://example.com/hook')).toMatch(/https/);
    expect(httpsUrl('example.com')).toMatch(/full URL/);
  });
  it('puts server messages next to their fields', () => {
    const error = new ApiError({
      status: 400,
      code: 'validation-failed',
      title: 'Validation failed',
      errors: [
        { path: 'credentials.apiToken', code: 'x', message: 'Too long.' },
        { path: 'somethingElse', code: 'x', message: 'Ignored.' },
      ],
    });
    expect(serverFieldErrors(error, { apiToken: '' })).toEqual({ apiToken: 'Too long.' });
  });
});

describe('AC-02.1 permissions', () => {
  it('follows the permission table', () => {
    expect(roleCan('VIEWER', 'shipments.write')).toBe(false);
    expect(roleCan('OPERATOR', 'mappings.write')).toBe(true);
    expect(roleCan('OPERATOR', 'apiKeys.manage')).toBe(false);
    expect(roleCan('OWNER', 'members.manage')).toBe(true);
  });
});

describe('formats', () => {
  it('writes durations with at most two units', () => {
    expect([45, 720, 19_200, 259_200, 274_000].map(formatDuration)).toEqual([
      '45 s',
      '12 min',
      '5 h 20 min',
      '3 d',
      '3 d 4 h',
    ]);
  });
  it('writes times in both directions', () => {
    const now = Date.parse('2026-01-15T10:00:00Z');
    expect(formatRelative('2026-01-15T09:30:00Z', now)).toBe('30 min ago');
    expect(formatRelative('2026-01-15T10:00:12Z', now)).toBe('in 12 s');
  });
  it('AC-23.1 says that a rate without data is unknown', () => {
    expect(formatPercent(null)).toBe('No data');
    expect(formatPercent(0.8333)).toBe('83.3%');
  });
});
