import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { signWebhook } from '../src/common/webhook-signature.js';
import { TestApp, Workspace } from './support/app.js';

describe('inbound webhooks', () => {
  let app: TestApp;
  let shop: Workspace;
  let hookPath: string;
  let secret: string;
  let messages = 0;

  beforeAll(async () => {
    app = await TestApp.start();
    shop = await app.signup();
    const account = (await shop.get('/carrier-accounts/simulator')).body;
    hookPath = new URL(account.inboundWebhookUrl).pathname;
    secret = account.simulatorWebhookSecret;
    await shop.receiveWebhooks();
  });
  afterAll(() => app.stop());

  const minutesAgo = (minutes: number) => new Date(app.clock.now().getTime() - minutes * 60_000);
  const step = (status: string, time: Date | string, location?: string, note?: string) => ({
    status,
    occurredAt: typeof time === 'string' ? time : time.toISOString(),
    location,
    note,
  });
  const send = (trackingNumber: string, events: object[], options: { secret?: string } = {}) => {
    messages += 1;
    const body = JSON.stringify({ trackingNumber, events });
    const signed = signWebhook(
      [options.secret ?? secret],
      `message-${messages}`,
      app.clock.now(),
      body,
    );
    return app.call('post', hookPath, {
      headers: { 'content-type': 'application/json', ...signed },
      body,
    });
  };
  const deliveriesOf = async (id: string) => {
    await app.work();
    return shop.deliveries(`&shipmentId=${id}`);
  };

  it('AC-13.1 answers before it processes the event', async () => {
    const { id } = await shop.register('SIMN0000000101');
    const answer = await send('SIMN0000000101', [
      step('Shipment picked up', minutesAgo(5), 'Pune'),
    ]);
    expect(answer).toMatchObject({ status: 200, body: { received: true } });
    expect((await shop.shipment(id)).eventCount).toBe(0);
    await app.work();
    expect(await shop.shipment(id)).toMatchObject({
      status: 'PICKED_UP',
      lastLocation: 'Pune',
      events: [{ source: 'WEBHOOK', rawStatus: 'Shipment picked up' }],
    });
  });

  it('AC-14.1 the same webhook five times gives one event and one delivery', async () => {
    const { id } = await shop.register('SIMN0000000102');
    const event = step('Out for delivery', minutesAgo(5), 'Pune');
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => send('SIMN0000000102', [event])),
    );
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
    // Five workers at the same time compete for the shipment.
    await Promise.all(Array.from({ length: 5 }, () => app.work()));
    expect((await shop.shipment(id)).eventCount).toBe(1);
    const deliveries = await deliveriesOf(id);
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({
      eventType: 'shipment.status_changed',
      status: 'SUCCEEDED',
      trackingNumber: 'SIMN0000000102',
      eventStatus: 'OUT_FOR_DELIVERY',
    });
    await shop.delete(`/shipments/${id}`);
    const { body } = await shop.get(`/webhook-deliveries/${deliveries[0].id}`);
    expect(body).toMatchObject({
      shipmentId: null,
      trackingNumber: null,
      eventStatus: 'OUT_FOR_DELIVERY',
    });
  });

  it('AC-14.2 a poll and a webhook that report the same event give one event', async () => {
    const shipment = await shop.simulate({ scenario: 'NORMAL_DELIVERY', channel: 'BOTH' });
    await app.pass(340, 5);
    const { events } = await shop.shipment(shipment.id);
    expect(events).toHaveLength(7);
    const [first] = events;
    await send(shipment.trackingNumber, [
      step(' DELIVERED! ', first.eventTime.replace(/\.\d+Z/, '.999Z')),
    ]);
    await app.work();
    expect((await shop.shipment(shipment.id)).eventCount).toBe(7);
  });

  it('AC-14.2 a known event takes over the location and remark that it lacks', async () => {
    const { id } = await shop.register('SIMN0000000103');
    const time = minutesAgo(5);
    await send('SIMN0000000103', [step('Undelivered', time)]);
    await app.work();
    await send('SIMN0000000103', [step('Undelivered', time, 'Pune', 'Customer refused')]);
    await app.work();
    expect(await shop.shipment(id)).toMatchObject({
      eventCount: 1,
      lastLocation: 'Pune',
      events: [{ location: 'Pune', remark: 'Customer refused' }],
      insights: [{ category: 'REFUSED', remark: 'Customer refused' }],
    });
  });

  it('AC-14.4 a late event joins the timeline and does not move the status back', async () => {
    const { id } = await shop.register('SIMN0000000104');
    await send('SIMN0000000104', [step('Delivered', minutesAgo(5))]);
    await app.work();
    await send('SIMN0000000104', [step('Out for delivery', minutesAgo(60))]);
    await app.work();
    const shipment = await shop.shipment(id);
    expect(shipment).toMatchObject({ status: 'DELIVERED', statusSequence: 1 });
    expect(shipment.events.map(({ status }: any) => status)).toEqual([
      'DELIVERED',
      'OUT_FOR_DELIVERY',
    ]);
    expect(await deliveriesOf(id)).toHaveLength(1);
  });

  it('AC-14.3 events in any order of arrival end with the same status', async () => {
    const events = [
      step('Return to origin initiated', minutesAgo(30)),
      step('In transit', minutesAgo(20)),
      step('Delivered', minutesAgo(10)),
    ];
    const orders = [
      [0, 1, 2],
      [2, 1, 0],
      [1, 2, 0],
    ];
    for (const [index, order] of orders.entries()) {
      const number = `SIMN000000020${index}`;
      const { id } = await shop.register(number);
      for (const position of order) {
        await send(number, [events[position]!]);
        await app.work();
      }
      expect((await shop.shipment(id)).status).toBe('RTO_DELIVERED');
    }
  });

  it('AC-13.2 a wrong signature, key or missing secret look the same and store nothing', async () => {
    const stored = await app.prisma.rawPayload.count();
    const other = await app.signup();
    const delhivery = await other.configure('delhivery', { apiToken: 'token' });
    expect(delhivery.webhookVerification).toBe('MISSING_TOKEN');
    const body = JSON.stringify({ trackingNumber: 'SIMN0000000101', events: [] });
    const call = (path: string, headers = {}) =>
      app.call('post', path, { headers: { 'content-type': 'application/json', ...headers }, body });
    const signed = { ...signWebhook([secret], 'message', app.clock.now(), body) };
    const answers = [
      await send('SIMN0000000101', [], { secret: `whsec_${Buffer.alloc(32).toString('base64')}` }),
      await call(hookPath),
      await call(`/api/v1/hooks/simulator/${'0'.repeat(48)}`, signed),
      await call(new URL(delhivery.inboundWebhookUrl).pathname, { authorization: 'Bearer ' }),
    ];
    const problems = answers.map(({ status, body: problem }) => [
      status,
      problem.code,
      problem.detail,
    ]);
    expect(new Set(problems.map((problem) => JSON.stringify(problem))).size).toBe(1);
    expect(problems[0]!.slice(0, 2)).toEqual([401, 'invalid-signature']);
    expect(await app.prisma.rawPayload.count()).toBe(stored);
  });

  it('AC-13.4 the key does not appear in a problem document', async () => {
    const answer = await app.call('post', hookPath, { body: {} });
    expect(answer.body.instance).toBe('/api/v1/hooks/simulator/redacted');
    expect(JSON.stringify(answer.body)).not.toContain(hookPath.split('/').at(-1));
  });

  it('AC-13.5 ignores numbers that are not registered', async () => {
    const answer = await send('SIMN9999999999', [step('Delivered', minutesAgo(1))]);
    expect(answer.status).toBe(200);
    await app.work();
    const payload = await app.prisma.rawPayload.findFirstOrThrow({ orderBy: { id: 'desc' } });
    expect(payload).toMatchObject({ state: 'IGNORED', shipmentId: null });
  });

  it('keeps a signed body in another format as failed', async () => {
    const body = JSON.stringify({ hello: 'world' });
    const signed = signWebhook([secret], 'format', app.clock.now(), body);
    const headers = { 'content-type': 'application/json', ...signed };
    expect((await app.call('post', hookPath, { headers, body })).status).toBe(200);
    await app.work();
    const payload = await app.prisma.rawPayload.findFirstOrThrow({ orderBy: { id: 'desc' } });
    expect(payload).toMatchObject({ state: 'FAILED', attempts: 1 });
  });

  it('queues a payload again when its job was lost', async () => {
    const { id } = await shop.register('SIMN0000000105');
    await send('SIMN0000000105', [step('Delivered', minutesAgo(1))]);
    await app.prisma.$executeRaw`DELETE FROM pgboss.job WHERE name = 'ingest-webhook'`;
    await app.runTask('payload-sweep');
    await app.work();
    expect((await shop.shipment(id)).eventCount).toBe(0);
    app.clock.advance(61);
    await app.runTask('payload-sweep');
    await app.work();
    expect((await shop.shipment(id)).status).toBe('DELIVERED');
  });

  it('AC-13.3 a replaced key stops working at once', async () => {
    const rotated = await shop.post('/carrier-accounts/simulator/rotate-inbound-key');
    expect(rotated.status).toBe(200);
    expect((await send('SIMN0000000101', [])).status).toBe(401);
    hookPath = new URL(rotated.body.inboundWebhookUrl).pathname;
    expect((await send('SIMN0000000101', [])).status).toBe(200);
  });
});
