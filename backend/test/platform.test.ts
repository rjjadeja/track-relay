import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import request from 'supertest';
import { ShipmentsService } from '../src/shipments/shipments.service.js';
import { TestApp, Workspace } from './support/app.js';

describe('platform', () => {
  let app: TestApp;
  let shop: Workspace;

  beforeAll(async () => {
    app = await TestApp.start();
    shop = await app.signup();
  });
  afterAll(() => app.stop());
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('AC-26.1 errors are problem documents', () => {
    it('for bodies that cannot be read', async () => {
      const post = async (type: string, body: string) => {
        const answer = await app.call('post', '/shipments', {
          token: shop.token,
          headers: { 'content-type': type },
          body,
        });
        expect(answer.headers['content-type']).toContain('application/problem+json');
        return [answer.status, answer.body.code];
      };
      expect(await post('application/json', '{"a":')).toEqual([400, 'malformed-body']);
      expect(await post('text/plain', 'text')).toEqual([415, 'unsupported-media-type']);
      expect(await post('application/json', `"${'x'.repeat(1_100_000)}"`)).toEqual([
        413,
        'payload-too-large',
      ]);
    });

    it('for unknown paths', async () => {
      const unknown = await request(app.url)
        .get('/api/v1/unknown')
        .set('Authorization', `Bearer ${shop.token}`);
      expect(unknown.status).toBe(404);
      expect(unknown.body.code).toBe('not-found');
      expect((await request(app.url).get('/other')).body.code).toBe('not-found');
    });

    it('with every invalid field', async () => {
      const { body } = await app.call('post', '/auth/signup', { body: { email: 'none', x: 1 } });
      expect(body.errors.map(({ path }: any) => path)).toEqual(
        expect.arrayContaining(['workspaceName', 'name', 'email', 'password', 'x']),
      );
    });

    it('without internals after an unexpected error', async () => {
      jest
        .spyOn(app.nest.get(ShipmentsService), 'list')
        .mockRejectedValue(new Error('relation "secret_table" does not exist'));
      const answer = await shop.get('/shipments');
      expect(answer).toMatchObject({ status: 500, body: { code: 'internal-error' } });
      expect(JSON.stringify(answer.body)).not.toContain('secret_table');
    });

    it('with the request id of the caller', async () => {
      const requestId = 'my-request-0001';
      const call = (id: string) =>
        app.call('get', '/shipments/unknown', {
          token: shop.token,
          headers: { 'X-Request-Id': id },
        });
      const answer = await call(requestId);
      expect(answer.body.requestId).toBe(requestId);
      expect(answer.headers['x-request-id']).toBe(requestId);
      expect((await call('bad id!')).body.requestId).not.toBe('bad id!');
    });
  });

  describe('AC-26.3 rate limits', () => {
    it('are shown in every answer and enforced', async () => {
      const token = await shop.apiKey('READ');
      const first = await app.call('get', '/carriers', { token });
      expect(first.headers).toMatchObject({
        'ratelimit-limit': '120',
        'ratelimit-remaining': '119',
        'ratelimit-reset': '60',
      });
      for (let count = 1; count < 120; count += 1) await app.call('get', '/carriers', { token });
      const refused = await app.call('get', '/carriers', { token });
      expect(refused).toMatchObject({ status: 429, body: { code: 'rate-limited' } });
      expect(refused.headers['retry-after']).toBe('60');
      app.clock.advance(60);
      expect((await app.call('get', '/carriers', { token })).status).toBe(200);
    });

    it('protect the login by address and by email', async () => {
      const login = (email: string, address?: string) =>
        app.call('post', '/auth/login', {
          body: { email, password: 'wrong password' },
          headers: address ? { 'X-Forwarded-For': address } : {},
        });
      const statuses = [];
      for (let count = 0; count < 6; count += 1) {
        statuses.push((await login('target@example.com')).status);
      }
      expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
      statuses.length = 0;
      for (let count = 0; count < 11; count += 1) {
        statuses.push((await login(`person-${count}@example.com`, '192.0.2.1')).status);
      }
      expect(statuses.slice(-2)).toEqual([401, 429]);
    });

    it('slow down guessing of API keys', async () => {
      const guess = () =>
        app.call('get', '/shipments', {
          token: `tr_00000000_${'B'.repeat(43)}`,
          headers: { 'X-Forwarded-For': '192.0.2.2' },
        });
      for (let count = 0; count < 60; count += 1) expect((await guess()).status).toBe(401);
      expect((await guess()).status).toBe(429);
    });
  });

  it('serves the documentation of the API', async () => {
    const contract = await request(app.url).get('/api/openapi.yaml');
    expect(contract.status).toBe(200);
    expect(contract.text).toContain('openapi: 3.1');
    expect((await request(app.url).get('/api/docs/')).status).toBe(200);
  });

  describe('requests of the dashboard from another origin', () => {
    const WEB = 'http://localhost:5182';

    it.each(['/health', '/api/v1/public/config', '/api/v1/shipments'])(
      'may read %s and its headers',
      async (path) => {
        const answer = await request(app.url).get(path).set('Origin', WEB);
        expect(answer.headers['access-control-allow-origin']).toBe(WEB);
        const exposed = answer.headers['access-control-expose-headers']!.toLowerCase().split(',');
        expect(exposed).toEqual(
          expect.arrayContaining([
            'retry-after',
            'x-request-id',
            'ratelimit-limit',
            'ratelimit-remaining',
            'ratelimit-reset',
          ]),
        );
        const other = await request(app.url).get(path).set('Origin', 'https://evil.example');
        expect(other.headers['access-control-allow-origin']).toBeUndefined();
      },
    );

    it('may send credentials and JSON', async () => {
      const answer = await request(app.url)
        .options('/api/v1/shipments')
        .set('Origin', WEB)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'authorization,content-type');
      expect(answer.status).toBe(204);
      expect(answer.headers['access-control-allow-origin']).toBe(WEB);
      expect(answer.headers['access-control-allow-headers']).toContain('Authorization');
    });
  });

  it('AC-27.1 reports its health', async () => {
    const health = async () => app.call('get', '/health');
    expect(await health()).toMatchObject({
      status: 200,
      body: { status: 'degraded', checks: { database: 'up', queue: 'up', scheduler: 'late' } },
    });
    jest.spyOn(app.prisma, '$queryRaw').mockRejectedValue(new Error('connection refused'));
    expect(await health()).toMatchObject({
      status: 503,
      body: { status: 'unavailable', checks: { database: 'down' } },
    });
  });

  it('removes data that nobody needs any more', async () => {
    const other = await app.signup();
    await other.simulate({ scenario: 'NORMAL_DELIVERY' });
    const kept = await other.simulate({ scenario: 'NORMAL_DELIVERY' });
    const [first] = (await other.get('/shipments?limit=100')).body.data.filter(
      ({ id }: any) => id !== kept.id,
    );
    await other.delete(`/shipments/${first.id}`);
    app.clock.advance(8 * 86_400);
    await app.runTask('cleanup');
    const where = { tenantId: other.tenantId };
    const journeys = await app.prisma.simulatorJourney.findMany({ where });
    expect(journeys.map(({ trackingNumber }) => trackingNumber)).toEqual([kept.trackingNumber]);
    expect(await app.prisma.refreshToken.count()).toBe(0);
  });
});
