import { describe, expect, it } from '@jest/globals';
import { removePersonalFields } from './personal-fields.js';

describe('AC-10.2 personal fields', () => {
  it('are removed at any depth and in any spelling', () => {
    expect(
      removePersonalFields({
        AWB: '123',
        Consignee: { Name: 'A Person' },
        scans: [{ received_by: 'A Person', location: 'Pune', 'Customer-Name': 'B' }],
        phone: null,
        time: new Date('2026-01-15T10:00:00Z'),
        text: 'a\u0000b',
      }),
    ).toEqual({
      AWB: '123',
      Consignee: '[removed]',
      scans: [{ received_by: '[removed]', location: 'Pune', 'Customer-Name': '[removed]' }],
      phone: null,
      time: '2026-01-15T10:00:00.000Z',
      text: 'ab',
    });
  });
});
