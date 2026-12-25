import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import nock from 'nock';
import { TestApp, Workspace } from './support/app.js';
import { FakeCarrier } from './support/fakes.js';

describe('carriers', () => {
  let app: TestApp;
  let shop: Workspace;
  const swift = new FakeCarrier('swift');

  beforeAll(async () => {
    nock.disableNetConnect();
    nock.enableNetConnect('127.0.0.1');
    app = await TestApp.start({ carriers: [() => swift] });
    shop = await app.signup();
  });
  afterAll(async () => {
    await app.stop();
    nock.enableNetConnect();
    nock.restore();
  });

  it('AC-05.1 AC-05.2 lists every carrier with what it can do', async () => {
    const { data } = (await shop.get('/carriers')).body;
    const summary = data.map((carrier: any) => [
      carrier.code,
      carrier.availability,
      carrier.configured,
      carrier.health,
    ]);
    expect(summary).toEqual([
      ['bluedart', 'STUB', false, 'OPERATIONAL'],
      ['delhivery', 'AVAILABLE', false, 'OPERATIONAL'],
      ['shadowfax', 'STUB', false, 'OPERATIONAL'],
      ['shiprocket', 'AVAILABLE', false, 'OPERATIONAL'],
      ['simulator', 'AVAILABLE', true, 'OPERATIONAL'],
      ['swift', 'AVAILABLE', false, 'OPERATIONAL'],
    ]);
  });

  it('AC-26.2 pages through carriers by code', async () => {
    const first = (await shop.get('/carriers?limit=4')).body;
    const second = (await shop.get(`/carriers?limit=4&cursor=${first.page.nextCursor}`)).body;
    expect([...first.data, ...second.data].map(({ code }: any) => code)).toHaveLength(6);
    expect(second.page).toEqual({ limit: 4, hasMore: false, nextCursor: null });
  });

  it('AC-06.1 stores credentials encrypted and never shows them', async () => {
    const other = await app.signup();
    const credentials = { apiToken: 'very-secret-token', webhookToken: 'very-secret-hook' };
    const created = await other.put('/carrier-accounts/delhivery', { credentials });
    expect(created).toMatchObject({
      status: 201,
      body: {
        status: 'ACTIVE',
        configuredFields: ['apiToken', 'webhookToken'],
        webhookVerification: 'CONFIGURED',
        simulatorWebhookSecret: null,
      },
    });
    expect((await other.put('/carrier-accounts/delhivery', { credentials })).status).toBe(200);
    const answers = [created, await other.get('/carrier-accounts'), await other.get('/carriers')];
    expect(JSON.stringify(answers)).not.toContain('very-secret');
    const stored = await app.prisma.carrierAccount.findFirstOrThrow({
      where: { tenantId: other.tenantId, carrierCode: 'delhivery' },
    });
    expect(JSON.stringify(stored)).not.toContain('very-secret');
    expect(stored.credentialsEnc).toMatch(/^v1\./);

    expect((await other.delete('/carrier-accounts/delhivery')).status).toBe(204);
    expect((await other.get('/carrier-accounts/delhivery')).status).toBe(404);
    expect((await other.delete('/carrier-accounts/delhivery')).status).toBe(404);
  });

  it('checks the fields of the carrier', async () => {
    const answer = await shop.put('/carrier-accounts/delhivery', { credentials: { other: 'x' } });
    expect(answer.status).toBe(400);
    expect(answer.body.errors.map(({ path }: any) => path)).toEqual([
      'credentials.other',
      'credentials.apiToken',
    ]);
  });

  it('AC-06.3 has no credentials for stubs, the simulator or unknown carriers', async () => {
    const put = async (carrier: string) => {
      const { status, body } = await shop.put(`/carrier-accounts/${carrier}`, { credentials: {} });
      return [status, body.code];
    };
    expect(await put('bluedart')).toEqual([409, 'carrier-not-available']);
    expect(await put('simulator')).toEqual([409, 'carrier-managed']);
    expect(await put('unknown')).toEqual([404, 'not-found']);
    expect((await shop.delete('/carrier-accounts/simulator')).body.code).toBe('carrier-managed');
  });

  it('AC-07.3 real carriers without credentials report that they are not configured', async () => {
    for (const carrier of ['delhivery', 'shiprocket', 'bluedart', 'shadowfax']) {
      const body = { trackingNumber: '12345678901', carrier };
      expect(await shop.post('/shipments', body)).toMatchObject({
        status: 409,
        body: { code: 'carrier-not-configured' },
      });
    }
  });

  it('AC-06.4 polling stops after rejected credentials and resumes with new ones', async () => {
    const api = () => nock('https://track.delhivery.com').get('/api/v1/packages/json/').query(true);
    const other = await app.signup();
    await other.configure('delhivery', { apiToken: 'old' });
    const { id } = await other.register('12345678901', 'delhivery');
    api().reply(401);
    await app.tick();
    expect((await other.get('/carrier-accounts/delhivery')).body.status).toBe('AUTH_FAILED');
    expect((await other.shipment(id)).trackingState).toBe('CARRIER_AUTH_FAILED');
    app.clock.advance(60);
    await app.tick();

    const scan = { ScanType: 'UD', Scan: 'In Transit', ScanDateTime: '2026-01-15T10:30:05' };
    const Shipment = { AWB: '12345678901', Scans: [{ ScanDetail: scan }] };
    api().reply(200, { ShipmentData: [{ Shipment }] });
    await other.configure('delhivery', { apiToken: 'new' });
    app.clock.advance(60);
    await app.tick();
    expect(await other.shipment(id)).toMatchObject({ status: 'IN_TRANSIT', eventCount: 1 });
    expect(nock.pendingMocks()).toEqual([]);
  });

  it('AC-28.1 a carrier added with one adapter works everywhere', async () => {
    const account = await shop.configure('swift', { token: 'swift-token' });
    expect(account.carrier).toEqual({ code: 'swift', name: 'Carrier swift' });
    const detected = await shop.post('/carriers/detect', { trackingNumber: 'swift 0001' });
    expect(detected.body).toMatchObject({
      trackingNumber: 'SWIFT0001',
      selected: { code: 'swift' },
    });

    const { id } = await shop.register('SWIFT0001');
    const at = (minutes: number) => new Date(app.clock.now().getTime() - minutes * 60_000);
    swift.answer = (numbers) =>
      Promise.resolve(
        numbers.map((trackingNumber) => ({
          trackingNumber,
          found: true,
          events: [{ rawStatus: 'Moving', eventTime: at(30) }],
          raw: {},
        })),
      );
    await app.tick();
    expect(swift.calls.at(-1)).toEqual({
      numbers: ['SWIFT0001'],
      credentials: { token: 'swift-token' },
    });
    expect((await shop.shipment(id)).status).toBe('IN_TRANSIT');

    const hook = await app.call('post', new URL(account.inboundWebhookUrl).pathname, {
      headers: { 'x-token': 'swift-token' },
      body: { number: 'SWIFT0001', status: 'handed', time: at(1).toISOString() },
    });
    expect(hook.status).toBe(200);
    await app.work();
    expect((await shop.shipment(id)).status).toBe('DELIVERED');
  });
});
