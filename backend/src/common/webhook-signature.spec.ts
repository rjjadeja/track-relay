import { describe, expect, it } from '@jest/globals';
import { Webhook } from 'standardwebhooks';
import { newWebhookSecret, signWebhook, verifyWebhookSignature } from './webhook-signature.js';

const SECRET = 'whsec_AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=';
const NEW_SECRET = newWebhookSecret((length) => Buffer.alloc(length, 5));
const ID = 'evt_01900000-0000-7000-8000-000000000001';
const BODY = `{"id":"${ID}","type":"webhook.test"}`;
const TIME = new Date(1_767_225_600_000);

describe('AC-18.1 webhook signature', () => {
  it('matches the test vector', () => {
    expect(signWebhook([SECRET], ID, TIME, BODY)).toEqual({
      'webhook-id': ID,
      'webhook-timestamp': '1767225600',
      'webhook-signature': 'v1,BuqVOmTwqeUbO1wxDo3hOy+sHv4ClUqKfhAbox/UVqs=',
    });
  });

  it('is accepted by a Standard Webhooks library', () => {
    const headers = signWebhook([SECRET], ID, new Date(), BODY);
    expect(new Webhook(SECRET).verify(BODY, { ...headers })).toEqual(JSON.parse(BODY));
  });

  it('AC-17.1 verifies with the new and the old secret during a rotation', () => {
    const headers = signWebhook([NEW_SECRET, SECRET], ID, new Date(), BODY);
    for (const secret of [NEW_SECRET, SECRET]) {
      expect(() => new Webhook(secret).verify(BODY, { ...headers })).not.toThrow();
      expect(verifyWebhookSignature({ ...headers }, BODY, [secret], new Date())).toBe(true);
    }
  });

  it('makes secrets of 32 bytes', () => {
    expect(NEW_SECRET).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
  });
});

describe('signature check', () => {
  const headers = { ...signWebhook([SECRET], ID, TIME, BODY) };
  const check = (changes: object, body = BODY, secrets = [SECRET], now = TIME) =>
    verifyWebhookSignature({ ...headers, ...changes }, body, secrets, now);

  it('accepts a correct message', () => {
    expect(check({})).toBe(true);
    expect(check({ 'webhook-signature': `v1,wrong ${headers['webhook-signature']}` })).toBe(true);
  });

  it('rejects a changed body, id, time or secret', () => {
    expect(check({}, `${BODY} `)).toBe(false);
    expect(check({ 'webhook-id': 'evt_other' })).toBe(false);
    expect(check({ 'webhook-timestamp': '1767225601' })).toBe(false);
    expect(check({}, BODY, [NEW_SECRET])).toBe(false);
    expect(check({}, BODY, [])).toBe(false);
  });

  it('rejects missing or unreadable headers', () => {
    expect(verifyWebhookSignature({}, BODY, [SECRET], TIME)).toBe(false);
    expect(check({ 'webhook-timestamp': 'yesterday' })).toBe(false);
    expect(check({ 'webhook-signature': '' })).toBe(false);
  });

  it('rejects messages that are more than five minutes old or early', () => {
    const at = (seconds: number) => new Date(TIME.getTime() + seconds * 1000);
    expect(check({}, BODY, [SECRET], at(300))).toBe(true);
    expect(check({}, BODY, [SECRET], at(301))).toBe(false);
    expect(check({}, BODY, [SECRET], at(-301))).toBe(false);
  });
});
