import { describe, expect, it } from '@jest/globals';
import { loadConfig } from './config.js';

const REQUIRED = {
  DATABASE_URL: 'postgresql://user:password@localhost:5432/app',
  JWT_SECRET: 'x'.repeat(32),
  APP_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};
const load = (env: Record<string, string> = {}) => loadConfig({ ...REQUIRED, ...env });

describe('configuration', () => {
  it('has a default for everything that is not required', () => {
    const config = load();
    expect(config).toMatchObject({
      port: 8082,
      publicApiUrl: 'http://localhost:8082',
      corsAllowedOrigins: ['http://localhost:5182'],
      demoMode: false,
      schedulerEnabled: true,
      llm: { provider: 'gemini', apiKey: '', maxRequestsPerMinute: 4, maxRequestsPerDay: 200 },
      webhookRetryDelays: [0, 30, 120, 600, 1800, 7200, 21600, 43200],
    });
    expect(config.llm.model).not.toBe('');
  });

  it('treats an empty value as not set', () => {
    expect(load({ PORT: '', APP_ENCRYPTION_KEY_PREVIOUS: '' })).toMatchObject({ port: 8082 });
  });

  it('reads lists', () => {
    expect(load({ CORS_ALLOWED_ORIGINS: 'https://a.example, https://b.example' })).toMatchObject({
      corsAllowedOrigins: ['https://a.example', 'https://b.example'],
    });
  });

  it.each([
    ['DATABASE_URL', 'mysql://localhost/app'],
    ['JWT_SECRET', 'short'],
    ['APP_ENCRYPTION_KEY', 'c2hvcnQ='],
    ['PORT', 'http'],
    ['WEBHOOK_RETRY_DELAYS_SECONDS', '1,later'],
    ['LLM_PROVIDER', 'other'],
  ])('names %s when its value is invalid', (name, value) => {
    expect(() => load({ [name]: value })).toThrow(new RegExp(`Invalid configuration.*${name}`));
  });

  it('does not repeat an invalid secret in the message', () => {
    expect(() => load({ JWT_SECRET: 'my-short-secret' })).toThrow(
      expect.not.objectContaining({ message: expect.stringContaining('my-short-secret') }),
    );
  });

  it('reports to API Guardian only when that is switched on', () => {
    const target = { API_GUARDIAN_URL: 'https://guardian.example', API_GUARDIAN_KEY: 'agk_key' };
    expect(load(target).apiGuardian).toBeUndefined();
    expect(load({ ...target, API_GUARDIAN_ENABLED: 'true' }).apiGuardian).toEqual({
      url: 'https://guardian.example',
      key: 'agk_key',
    });
    expect(() => load({ API_GUARDIAN_ENABLED: 'true' })).toThrow(
      /API_GUARDIAN_URL: is required.*API_GUARDIAN_KEY: is required/,
    );
  });

  it('refuses trusted webhook hosts in production', () => {
    const env = { NODE_ENV: 'production', WEBHOOK_ALLOWED_HOSTS: 'localhost:9000' };
    expect(() => load(env)).toThrow('WEBHOOK_ALLOWED_HOSTS');
    expect(load({ ...env, ALLOW_LOCAL_WEBHOOKS: 'true' }).webhookAllowedHosts).toHaveLength(1);
  });
});
