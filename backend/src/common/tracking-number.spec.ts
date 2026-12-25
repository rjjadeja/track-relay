import { describe, expect, it } from '@jest/globals';
import { trackingNumber } from './tracking-number.js';

describe('AC-07.3 tracking number', () => {
  it('drops spaces and uses upper case', () => {
    expect(trackingNumber.parse(' simn 0000 000042 ')).toBe('SIMN0000000042');
  });

  it.each(['', '   ', 'abc', '-ABC1', 'AB/12', 'A'.repeat(65)])('rejects "%s"', (value) => {
    expect(trackingNumber.safeParse(value).success).toBe(false);
  });
});
