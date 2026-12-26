import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { testConfig } from '../../test/support/env.js';
import { FakeDns } from '../../test/support/fakes.js';
import { SafeHttpClient } from './safe-http-client.js';
import { WebhookUrlPolicy } from './url-policy.js';

describe('outbound webhook client', () => {
  const dns = new FakeDns();
  const requests: { url?: string; body: string; headers: http.IncomingHttpHeaders }[] = [];
  let server: http.Server;
  let client: SafeHttpClient;
  let origin: string;

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const { url, headers } = request;
        requests.push({ url, headers, body: Buffer.concat(chunks).toString() });
        if (url === '/ok') response.end('x'.repeat(600));
        else if (url === '/redirect') response.writeHead(302, { location: '/ok' }).end();
        else if (url === '/busy') response.writeHead(503, { 'retry-after': '120' }).end('busy');
        else if (url === '/large') response.end(Buffer.alloc(1_000_000, 'y'));
        else if (url === '/reset') request.socket.destroy();
        else response.writeHead(500, { 'retry-after': '120' }).end('failed');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    origin = `http://127.0.0.1:${port}`;
    const config = testConfig({ WEBHOOK_ALLOWED_HOSTS: `127.0.0.1:${port}` });
    client = new SafeHttpClient(new WebhookUrlPolicy(config, dns), dns);
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const post = (path: string) => client.post(`${origin}${path}`, { 'x-test': '1' }, '{"ü":1}');

  it('sends the exact body and keeps the start of the answer', async () => {
    expect(await post('/ok')).toEqual({ responseCode: 200, excerpt: 'x'.repeat(500) });
    expect(requests.at(-1)).toMatchObject({
      body: '{"ü":1}',
      headers: { 'x-test': '1', 'content-length': '8' },
    });
  });

  it('AC-18.2 reports a redirect and does not follow it', async () => {
    const count = requests.length;
    expect(await post('/redirect')).toMatchObject({
      responseCode: 302,
      error: 'REDIRECT_NOT_FOLLOWED',
    });
    expect(requests).toHaveLength(count + 1);
  });

  it('reports errors and the wish to wait', async () => {
    expect(await post('/error')).toEqual({
      responseCode: 500,
      error: 'HTTP_STATUS',
      excerpt: 'failed',
      retryAfterSeconds: undefined,
    });
    expect(await post('/busy')).toMatchObject({ responseCode: 503, retryAfterSeconds: 120 });
    expect(await post('/reset')).toEqual({ error: 'CONNECTION_FAILED' });
    expect((await post('/large')).responseCode).toBe(200);
  });

  it('hands messages for the test receiver to this server directly', async () => {
    const port = new URL(origin).port;
    const config = testConfig({ PUBLIC_API_URL: 'https://api.example.com', PORT: port });
    const own = new SafeHttpClient(new WebhookUrlPolicy(config, dns), dns);
    await own.post('https://api.example.com/api/v1/test-receiver/token', {}, '{}');
    expect(requests.at(-1)?.url).toBe('/api/v1/test-receiver/token');
    const count = requests.length;
    await own.post('https://api.example.com/api/v1/users', {}, '{}');
    expect(requests).toHaveLength(count);
  });

  it('AC-17.3 does not contact a name that now resolves to a private address', async () => {
    dns.records.set('moved.example.com', ['8.8.8.8', '127.0.0.1']);
    const send = (url: string) => client.post(url, {}, '{}');
    expect(await send('https://moved.example.com/')).toEqual({ error: 'BLOCKED_ADDRESS' });
    expect(await send('https://127.0.0.1/')).toEqual({ error: 'BLOCKED_ADDRESS' });
    expect(await send('https://[::1]/')).toEqual({ error: 'BLOCKED_ADDRESS' });
    expect(await send('http://moved.example.com/')).toEqual({ error: 'BLOCKED_ADDRESS' });
    expect(await send('https://missing.example.com/')).toEqual({ error: 'DNS_FAILURE' });
  });
});
