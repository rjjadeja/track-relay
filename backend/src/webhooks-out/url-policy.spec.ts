import { beforeEach, describe, expect, it } from '@jest/globals';
import { testConfig } from '../../test/support/env.js';
import { FakeDns } from '../../test/support/fakes.js';
import { WebhookUrlPolicy } from './url-policy.js';

const RECEIVER = 'http://localhost:8082/api/v1/test-receiver/token';

describe('AC-17.2 webhook URLs', () => {
  const dns = new FakeDns();
  const policy = new WebhookUrlPolicy(testConfig({ WEBHOOK_ALLOWED_HOSTS: 'localhost:9000' }), dns);

  beforeEach(() => {
    dns.records.set('hooks.example.com', ['93.184.215.14', '2606:4700::1']);
    dns.records.set('mixed.example.com', ['93.184.215.14', '10.0.0.5']);
  });

  it('accepts public https addresses and gives their normal form', async () => {
    expect(await policy.validate('https://HOOKS.example.com:443/path?a=1')).toBe(
      'https://hooks.example.com/path?a=1',
    );
    expect(await policy.validate('https://8.8.8.8/hook')).toBe('https://8.8.8.8/hook');
  });

  it.each([
    'not a url',
    'ftp://hooks.example.com/',
    'http://hooks.example.com/',
    'https://hooks.example.com:8443/',
    'https://user:password@hooks.example.com/',
    'https://hooks.example.com/#part',
    'https://hooks.example.com/#',
    'https://localhost/',
    'https://localhost./',
    'https://printer.local/',
    'https://metadata.google.internal/',
    'https://127.0.0.1/',
    'https://2130706433/',
    'https://0x7f.1/',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/',
    'https://[::ffff:10.0.0.1]/',
    'https://mixed.example.com/',
    'https://missing.example.com/',
    `https://hooks.example.com/${'a'.repeat(2048)}`,
  ])('rejects %s', async (url) => {
    await expect(policy.validate(url)).rejects.toMatchObject({
      code: 'webhook-url-rejected',
      status: 422,
    });
  });

  it('makes exceptions only for the test receiver and configured hosts', async () => {
    expect(await policy.validate(RECEIVER)).toBe(RECEIVER);
    expect(await policy.validate('http://localhost:9000/hook')).toBe('http://localhost:9000/hook');
    await expect(policy.validate('http://localhost:9001/hook')).rejects.toThrow();
    await expect(policy.validate('http://localhost:8082/api/v1/users')).rejects.toThrow();
    await expect(
      policy.validate('http://localhost:8082/api/v1/test-receiver/../users'),
    ).rejects.toThrow();
  });
});
