import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gunzipSync } from 'node:zlib';
import { TestApp } from './support/app.js';

/** Stands in for API Guardian and keeps what it receives. */
class Collector {
  readonly bodies: string[] = [];
  readonly keys = new Set<string | undefined>();
  private readonly server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const body = Buffer.concat(chunks);
      const packed = request.headers['content-encoding'] === 'gzip';
      this.bodies.push((packed ? gunzipSync(body) : body).toString());
      this.keys.add(request.headers['x-ingest-key'] as string | undefined);
      response.writeHead(202, { 'content-type': 'application/json' }).end('{}');
    });
  });

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): void {
    this.server.close();
  }

  get events(): any[] {
    return this.bodies.flatMap((body) => JSON.parse(body).events);
  }
}

describe('reports to API Guardian', () => {
  const collector = new Collector();
  let url: string;

  beforeAll(async () => {
    url = await collector.start();
  });
  afterAll(() => {
    collector.stop();
  });

  it('send nothing unless they are switched on', async () => {
    const app = await TestApp.start({
      env: { API_GUARDIAN_URL: url, API_GUARDIAN_KEY: 'agk_key' },
    });
    await app.signup();
    await app.stop();
    expect(collector.bodies).toEqual([]);
  });

  it('hold the outline of each request and no content or identity', async () => {
    const app = await TestApp.start({
      env: { API_GUARDIAN_ENABLED: 'true', API_GUARDIAN_URL: url, API_GUARDIAN_KEY: 'agk_key' },
    });
    const shop = await app.signup();
    const shipment = await shop.simulate({ scenario: 'NORMAL_DELIVERY' });
    await shop.get(`/shipments/${shipment.id}?secret=query-value`);
    await app.call('get', '/health');
    // Waiting events are sent before the service ends.
    await app.stop();

    const { events } = collector;
    expect(collector.keys).toEqual(new Set(['agk_key']));
    expect(events).toContainEqual(
      expect.objectContaining({ method: 'POST', route: '/api/v1/auth/signup', status: 201 }),
    );
    const read = events.find(({ route }) => route === '/api/v1/shipments/{id}');
    expect(read).toMatchObject({ method: 'GET', status: 200, authenticated: true });
    expect(events.map(({ route }) => route)).not.toContain('/health');
    // The visitor before the signup and the user after it are two callers.
    expect(new Set(events.map(({ client_id: client }) => client)).size).toBe(2);
    const sent = collector.bodies.join('');
    for (const secret of [shop.token, shop.tenantId, shipment.id, 'query-value', '@']) {
      expect(sent).not.toContain(secret);
    }
  });
});
