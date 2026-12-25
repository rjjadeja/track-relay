import { createHmac } from 'node:crypto';
import { constantTimeEqual } from './hash.js';

const SECRET_PREFIX = 'whsec_';
const TOLERANCE_SECONDS = 300;

export interface SignedHeaders {
  'webhook-id': string;
  'webhook-timestamp': string;
  'webhook-signature': string;
}

export function newWebhookSecret(randomBytes: (length: number) => Buffer): string {
  return SECRET_PREFIX + randomBytes(32).toString('base64');
}

export function signatureOf(secret: string, id: string, timestamp: string, body: Buffer | string) {
  const key = Buffer.from(secret.slice(SECRET_PREFIX.length), 'base64');
  const hmac = createHmac('sha256', key).update(`${id}.${timestamp}.`).update(body);
  return `v1,${hmac.digest('base64')}`;
}

/** Signs with every secret, newest first, as the Standard Webhooks format allows. */
export function signWebhook(
  secrets: string[],
  id: string,
  now: Date,
  body: Buffer | string,
): SignedHeaders {
  const timestamp = Math.floor(now.getTime() / 1000).toString();
  return {
    'webhook-id': id,
    'webhook-timestamp': timestamp,
    'webhook-signature': secrets
      .map((secret) => signatureOf(secret, id, timestamp, body))
      .join(' '),
  };
}

export function verifyWebhookSignature(
  headers: Record<string, string>,
  body: Buffer | string,
  secrets: string[],
  now: Date,
): boolean {
  const id = headers['webhook-id'];
  const timestamp = headers['webhook-timestamp'];
  const given = headers['webhook-signature']?.split(' ');
  if (!id || !timestamp || !given || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false;
  return secrets.some((secret) => {
    const expected = signatureOf(secret, id, timestamp, body);
    return given.some((signature) => constantTimeEqual(signature, expected));
  });
}
