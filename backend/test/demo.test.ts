import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { DemoService } from '../src/demo/demo.service.js';
import { PASSWORD, TestApp, Workspace } from './support/app.js';

describe('demo workspace', () => {
  let app: TestApp;
  let demo: Workspace;

  beforeAll(async () => {
    app = await TestApp.start({ env: { DEMO_MODE: 'true' } });
    demo = await signIn();
  });
  afterAll(() => app.stop());

  const signIn = async () => {
    const { status, body } = await app.call('post', '/auth/demo');
    expect(status).toBe(200);
    return new Workspace(app, body.accessToken, body.refreshToken, body.user.email, body.tenant.id);
  };
  const references = async () => {
    const shipments = await app.prisma.shipment.findMany({
      where: { tenantId: demo.tenantId, reference: { startsWith: 'DEMO-' } },
      orderBy: { reference: 'asc' },
      include: { events: { select: { id: true } } },
    });
    return shipments.map((shipment) => [
      shipment.reference,
      shipment.trackingNumber,
      shipment.currentStatus,
      shipment.events.length,
    ]);
  };

  it('AC-04.1 opens with history and journeys on the way', async () => {
    expect((await demo.get('/me')).body.tenant.isDemo).toBe(true);
    const rows = await references();
    expect(rows).toHaveLength(72);
    const count = (status: string) => rows.filter((row) => row[2] === status).length;
    expect([count('DELIVERED'), count('RTO_DELIVERED'), count('IN_TRANSIT')]).toEqual([62, 8, 2]);
    const running = await app.prisma.simulatorJourney.count({
      where: { tenantId: demo.tenantId, endsAt: { gt: app.clock.now() } },
    });
    expect(running).toBe(6);
    await app.tick();
    const live = (await demo.get('/shipments?limit=6')).body.data;
    expect(live.map(({ reference }: any) => reference.slice(0, 5))).toEqual(Array(6).fill('LIVE-'));
    expect(live.every(({ lastEventAt }: any) => lastEventAt !== null)).toBe(true);
    expect((await app.call('get', '/public/config')).body).toEqual({
      demoEnabled: true,
      aiMode: 'FALLBACK',
    });
    await app.runTask('stuck-scan');
    expect((await demo.get('/insights/stuck?state=OPEN')).body.data.length).toBeGreaterThan(0);
  });

  it('AC-04.1 the last seven days hold deliveries on several days', async () => {
    const since = new Date(app.clock.now().getTime() - 7 * 86_400_000);
    const shipments = await app.prisma.shipment.findMany({
      where: { tenantId: demo.tenantId, currentStatus: 'DELIVERED', lastEventAt: { gte: since } },
    });
    const days = new Set(
      shipments.map(({ lastEventAt }) => lastEventAt!.toISOString().slice(0, 10)),
    );
    expect(days.size).toBeGreaterThanOrEqual(5);
    const { deliveredLast7Days } = (await demo.get('/insights/summary')).body;
    expect(deliveredLast7Days).toBe(shipments.length);
  });

  it('AC-04.1 the published password works as well', async () => {
    const { status } = await app.call('post', '/auth/login', {
      body: { email: 'demo@trackrelay.example', password: 'demo-track-relay' },
    });
    expect(status).toBe(200);
  });

  it('AC-04.2 keeps visitors from harming each other', async () => {
    const { id } = (await demo.get('/me')).body.user;
    const answers = [
      await demo.put('/carrier-accounts/delhivery', { credentials: { apiToken: 'real' } }),
      await demo.post('/users', {
        name: 'Visitor',
        email: 'x@example.com',
        password: PASSWORD,
        role: 'VIEWER',
      }),
      await demo.patch(`/users/${id}`, { name: 'Visitor' }),
      await demo.delete(`/users/${id}`),
      await demo.post('/me/password', {
        currentPassword: 'demo-track-relay',
        newPassword: PASSWORD,
      }),
      await demo.post('/webhook-endpoints', { url: 'https://8.8.8.8/hook' }),
    ];
    for (const { status, body } of answers) {
      expect([status, body.code]).toEqual([403, 'demo-restricted']);
    }
  });

  it('repeating the seed changes nothing', async () => {
    const before = await app.prisma.shipment.count();
    await app.nest.get(DemoService).ensure();
    expect(await app.prisma.shipment.count()).toBe(before);
  });

  it('AC-27.3 the reset restores the seed and leaves other workspaces alone', async () => {
    const other = await app.signup();
    const foreign = await other.simulate({ scenario: 'NORMAL_DELIVERY' });
    const before = await references();
    const extra = await demo.register('SIMN7777777777');
    const [first] = (await demo.get('/shipments?q=DEMO-0001')).body.data;
    await demo.delete(`/shipments/${first.id}`);
    await demo.apiKey();
    const { data } = (await demo.get('/status-mappings?limit=1')).body;
    await demo.put(`/status-mappings/${data[0].id}`, { status: 'CANCELLED' });

    await app.runTask('demo-reset');
    await app.tick();
    expect(await references()).toEqual(before);
    expect((await demo.get(`/shipments/${extra.id}`)).status).toBe(404);
    expect((await demo.get('/api-keys')).body.data).toEqual([]);
    expect((await demo.get('/webhook-endpoints')).body.data).toHaveLength(1);
    const refreshed = await app.call('post', '/auth/refresh', {
      body: { refreshToken: demo.refreshToken },
    });
    expect(refreshed.status).toBe(200);
    expect((await other.get(`/shipments/${foreign.id}`)).status).toBe(200);
  });

  it('starts new journeys when others end', async () => {
    app.clock.advance(3 * 3600);
    await app.runTask('demo-top-up');
    const running = await app.prisma.simulatorJourney.count({
      where: { tenantId: demo.tenantId, endsAt: { gt: app.clock.now() } },
    });
    expect(running).toBe(6);
  });
});

describe('without demo mode', () => {
  it('AC-04.1 there is no demo', async () => {
    const app = await TestApp.start();
    expect((await app.call('post', '/auth/demo')).status).toBe(404);
    expect((await app.call('get', '/public/config')).body.demoEnabled).toBe(false);
    expect(await app.prisma.tenant.count()).toBe(0);
    await app.stop();
  });
});
