import { describe, expect, it } from '@jest/globals';
import { ProblemException, safePath } from './problem.js';

describe('AC-26.1 problem documents', () => {
  it('describe the error with a stable code', () => {
    const problem = new ProblemException('unknown-carrier', 'There is no carrier with this code.');
    expect(problem.toDocument('request-1', '/api/v1/shipments')).toEqual({
      type: '/problems/unknown-carrier',
      title: 'Unknown carrier',
      status: 422,
      detail: 'There is no carrier with this code.',
      instance: '/api/v1/shipments',
      code: 'unknown-carrier',
      requestId: 'request-1',
    });
  });

  it.each([
    ['/api/v1/hooks/delhivery/secret-key?x=1', '/api/v1/hooks/delhivery/redacted'],
    ['/api/v1/test-receiver/secret-token', '/api/v1/test-receiver/redacted'],
    ['/api/v1/test-receiver/messages', '/api/v1/test-receiver/messages'],
    ['/api/v1/shipments?q=text', '/api/v1/shipments'],
  ])('AC-13.4 show %s as %s', (url, path) => {
    expect(safePath(url)).toBe(path);
  });
});
