import { describe, expect, it } from '@jest/globals';
import { SecretBox, secretContext } from './secret-box.js';

const KEY = Buffer.from('AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=', 'base64');
const OLD_KEY = Buffer.alloc(32, 9);
const TENANT = '00000000-0000-7000-8000-000000000001';
const OTHER_TENANT = '00000000-0000-7000-8000-000000000002';
const fixedIv = (length: number) => Buffer.alloc(length, 3);

describe('AC-06.1 secret box', () => {
  const box = new SecretBox(KEY, undefined, fixedIv);
  const context = secretContext.credentials(TENANT, 'delhivery');

  it('matches the test vector', () => {
    expect(box.encrypt('{"apiToken":"example"}', context)).toBe(
      'v1.75877bb4.AwMDAwMDAwMDAwMD.QML7qtZc55R2Vq2VVvZoag.vt-aWX6rFhq4y2YKoOIx1G27fz0cjA',
    );
  });

  it('gives back what was encrypted', () => {
    for (const text of ['', 'plain', 'ü 日本 "quotes"']) {
      expect(box.decrypt(box.encrypt(text, context), context)).toBe(text);
    }
  });

  it('AC-06.2 does not decrypt in the place of another tenant or carrier', () => {
    const envelope = box.encrypt('secret', context);
    expect(() =>
      box.decrypt(envelope, secretContext.credentials(OTHER_TENANT, 'delhivery')),
    ).toThrow();
    expect(() => box.decrypt(envelope, secretContext.inboundKey(TENANT, 'delhivery'))).toThrow();
  });

  it('detects a changed ciphertext', () => {
    const parts = box.encrypt('secret', context).split('.');
    parts[4] = Buffer.from('forged').toString('base64url');
    expect(() => box.decrypt(parts.join('.'), context)).toThrow();
  });

  it('reads values of the previous key and writes with the current one', () => {
    const old = new SecretBox(OLD_KEY, undefined, fixedIv).encrypt('secret', context);
    const rotated = new SecretBox(KEY, OLD_KEY, fixedIv);
    expect(rotated.decrypt(old, context)).toBe('secret');
    expect(rotated.encrypt('secret', context)).toMatch(/^v1\.75877bb4\./);
    expect(() => box.decrypt(old, context)).toThrow('unknown format or key');
  });

  it.each(['', 'v1', 'v2.75877bb4.a.b.c', 'plain text'])('rejects the text "%s"', (text) => {
    expect(() => box.decrypt(text, context)).toThrow('unknown format or key');
  });
});
