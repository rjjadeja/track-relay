import { createCipheriv, createDecipheriv } from 'node:crypto';
import { sha256Hex } from './hash.js';

const VERSION = 'v1';
const IV_BYTES = 12;

/** AES 256 GCM envelope: `v1.{keyId}.{iv}.{tag}.{ciphertext}`. */
export class SecretBox {
  private readonly keys = new Map<string, Buffer>();
  private readonly currentKeyId: string;

  constructor(
    currentKey: Buffer,
    previousKey: Buffer | undefined,
    private readonly randomBytes: (length: number) => Buffer,
  ) {
    if (previousKey) this.keys.set(keyIdOf(previousKey), previousKey);
    this.currentKeyId = keyIdOf(currentKey);
    this.keys.set(this.currentKeyId, currentKey);
  }

  /** `context` ties the value to its place, so a copy in another row does not decrypt. */
  encrypt(plainText: string, context: string): string {
    const key = this.keys.get(this.currentKeyId)!;
    const iv = this.randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(context, 'utf8'));
    const cipherText = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
    const parts = [iv, cipher.getAuthTag(), cipherText].map((part) => part.toString('base64url'));
    return [VERSION, this.currentKeyId, ...parts].join('.');
  }

  decrypt(envelope: string, context: string): string {
    const [version, keyId, iv, tag, cipherText] = envelope.split('.');
    const key = keyId === undefined ? undefined : this.keys.get(keyId);
    if (version !== VERSION || !key || !iv || !tag || cipherText === undefined) {
      throw new Error('The encrypted value has an unknown format or key.');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), {
      authTagLength: 16,
    });
    decipher.setAAD(Buffer.from(context, 'utf8'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(cipherText, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }
}

function keyIdOf(key: Buffer): string {
  return sha256Hex(key).slice(0, 8);
}

export const secretContext = {
  credentials: (tenantId: string, carrierCode: string) =>
    `carrier_account.credentials:${tenantId}:${carrierCode}`,
  inboundKey: (tenantId: string, carrierCode: string) =>
    `carrier_account.inbound_key:${tenantId}:${carrierCode}`,
  endpointSecret: (endpointId: string) => `webhook_endpoint.secret:${endpointId}`,
};
