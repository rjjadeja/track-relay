import { AppConfig, loadConfig } from '../../src/common/config.js';

/** Settings of the tests. Background work runs only when a test asks for it. */
export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: process.env['TEST_DATABASE_URL'] ?? 'postgresql://localhost/not-used',
    JWT_SECRET: 'integration-test-secret-integration-test',
    APP_ENCRYPTION_KEY: Buffer.alloc(32, 2).toString('base64'),
    SCHEDULER_ENABLED: 'false',
    LOG_LEVEL: 'silent',
    ...overrides,
  });
}
