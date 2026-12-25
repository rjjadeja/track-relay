import { describe, expect, it } from '@jest/globals';
import { maskText } from './mask.js';
import { jsonSchemaOf, STATUS_MAPPING, STUCK_EXPLANATION } from './purposes.js';

describe('AC-15.3 answers of the model', () => {
  it('have a strict JSON schema', () => {
    expect(jsonSchemaOf(STATUS_MAPPING)).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['status', 'confidence'],
      properties: { confidence: { type: 'number', minimum: 0, maximum: 1 } },
    });
  });

  it.each([
    { status: 'LOST_IN_SPACE', confidence: 1 },
    { status: 'DELIVERED', confidence: 1.1 },
    { status: 'DELIVERED' },
    { status: 'DELIVERED', confidence: 1, note: 'extra' },
  ])('are refused when they differ from it: %j', (answer) => {
    expect(STATUS_MAPPING.answer.safeParse(answer).success).toBe(false);
  });

  it('AC-21.3 may only use numbers of the question in an explanation', () => {
    const input = {
      status: 'IN_TRANSIT',
      lastPhrase: 'DEPARTED ORIGIN HUB',
      silenceHours: 25,
      thresholdHours: 22,
    };
    const accepts = (explanation: string) => STUCK_EXPLANATION.accepts!({ explanation }, input);
    expect(accepts('The parcel left the hub and had no update for 25 hours.')).toBe(true);
    expect(accepts('It has been silent for 26 hours.')).toBe(false);
    expect(accepts('Silent for 25 hours.\nCall us.')).toBe(false);
    expect(accepts('Silent for 25 hours, see https://example.com')).toBe(false);
  });
});

describe('text for the model', () => {
  it('holds no long numbers, addresses or links', () => {
    expect(
      maskText('Call 9876543210 or a.person@example.com, see https://example.com/x  now'),
    ).toBe('Call # or see now');
    expect(maskText('x'.repeat(400))).toHaveLength(300);
  });
});
