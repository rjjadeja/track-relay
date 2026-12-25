import react from '@vitejs/plugin-react';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * The refresh token lives in localStorage, so a strict policy is the main defence against
 * injected scripts. It is part of the page itself, which keeps it identical on every host.
 */
function contentSecurityPolicy(apiUrl: string): Plugin {
  const policy = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    // React sets style attributes for measured widths.
    "style-src-attr 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    `connect-src 'self' ${apiUrl}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
        injectTo: 'head-prepend',
      },
    ],
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const apiUrl = env.VITE_API_URL ?? 'http://localhost:8082';
  return {
    plugins: [react(), contentSecurityPolicy(apiUrl)],
    // The request mock worker is only served in mock mode and never reaches a build.
    publicDir: mode === 'mock' ? 'src/mocks/public' : false,
    server: { port: 5182, strictPort: true },
    preview: { port: 5182, strictPort: true },
    build: { sourcemap: false },
    test: {
      environment: 'jsdom',
      setupFiles: ['src/test/setup.ts'],
      maxWorkers: 2,
      css: false,
      restoreMocks: true,
      env: { VITE_API_URL: 'http://api.test', TZ: 'UTC' },
    },
  };
});
