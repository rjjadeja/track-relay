import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { TestApp, Workspace } from './support/app.js';

describe('shipments', () => {
  let app: TestApp;
  let shop: Workspace;
  let stranger: Workspace;

  beforeAll(async () => {
    app = await TestApp.start();
    shop = await app.signup();
    stranger = await app.signup();
  });
  afterAll(() => app.stop());

  it('AC-09.2 an empty workspace has an empty list', async () => {
    const empty = { data: [], page: { limit: 20, hasMore: false, nextCursor: null } };
    expect((await stranger.get('/shipments')).body).toEqual(empty);
    expect((await stranger.get('/insights/stuck')).body).toEqual(empty);
    expect((await stranger.get('/webhook-deliveries')).body).toEqual(empty);
  });

  it('AC-07.1 AC-08.1 registers a number once', async () => {
    const first = await shop.post('/shipments', {
      trackingNumber: 'simn 0000 000001',
      reference: 'ORDER-1',
      title: 'Lamp',
    });
    expect(first).toMatchObject({
      status: 201,
      body: {
        trackingNumber: 'SIMN0000000001',
        carrier: { code: 'simulator' },
        status: 'UNKNOWN',
        trackingState: 'ACTIVE',
      },
    });
    const second = await shop.post('/shipments', {
      trackingNumber: 'SIMN0000000001',
      title: 'Other',
    });
    expect(second).toMatchObject({ status: 200, body: { id: first.body.id, title: 'Lamp' } });
  });

  it('AC-07.1 parallel requests for a number give one shipment', async () => {
    const answers = await Promise.all(
      Array.from({ length: 5 }, () =>
        shop.post('/shipments', { trackingNumber: 'SIMN0000000002' }),
      ),
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 200, 200, 200, 201]);
    expect(new Set(answers.map(({ body }) => body.id)).size).toBe(1);
  });

  it('AC-07.2 takes 100 shipments at once and reports on each', async () => {
    const shipments = Array.from({ length: 100 }, (_, index) => ({
      trackingNumber: `SIMN10000000${String(index).padStart(2, '0')}`,
    }));
    shipments[97] = { trackingNumber: 'SIMN1000000000' };
    Object.assign(shipments[98]!, { carrier: 'nobody' });
    Object.assign(shipments[99]!, { trackingNumber: 'UNDETECTABLE-1' });
    const { status, body } = await shop.post('/shipments', { shipments });
    expect(status).toBe(200);
    expect(body.summary).toEqual({ created: 97, existing: 1, failed: 2 });
    expect(body.results[97]).toMatchObject({
      index: 97,
      outcome: 'EXISTING',
      shipment: { id: body.results[0].shipment.id },
    });
    expect(body.results[98].error.code).toBe('unknown-carrier');
    expect(body.results[99].error.code).toBe('carrier-undetermined');
  });

  it('AC-07.2 refuses 101 shipments and stores none', async () => {
    const shipments = Array.from({ length: 101 }, (_, index) => ({
      trackingNumber: `SIMN2000000${String(index).padStart(3, '0')}`,
    }));
    const answer = await shop.post('/shipments', { shipments });
    expect(answer).toMatchObject({ status: 400, body: { code: 'validation-failed' } });
    expect((await shop.get('/shipments?q=SIMN2000000')).body.data).toEqual([]);
  });

  it('AC-07.3 explains what is wrong with the input', async () => {
    const register = async (body: object) => {
      const answer = await shop.post('/shipments', body);
      return [answer.status, answer.body.code];
    };
    expect(await register({ trackingNumber: '' })).toEqual([400, 'validation-failed']);
    expect(await register({ trackingNumber: '!!!!' })).toEqual([400, 'validation-failed']);
    expect(await register({})).toEqual([400, 'validation-failed']);
    expect(await register({ trackingNumber: 'SIMN0000000009', extra: 1 })).toEqual([
      400,
      'validation-failed',
    ]);
    expect(await register({ trackingNumber: '12345678901', carrier: 'nobody' })).toEqual([
      422,
      'unknown-carrier',
    ]);
    expect(await register({ trackingNumber: '12345678901', carrier: 'delhivery' })).toEqual([
      409,
      'carrier-not-configured',
    ]);
  });

  it('AC-08.2 names the candidates when the carrier is not clear', async () => {
    const answer = await shop.post('/shipments', { trackingNumber: '12345678901' });
    expect(answer).toMatchObject({ status: 422, body: { code: 'carrier-undetermined' } });
    expect(answer.body.candidates.map(({ carrier }: any) => carrier.code)).toEqual([
      'delhivery',
      'bluedart',
      'shiprocket',
    ]);
  });

  it('AC-09.1 filters combine, newest first', async () => {
    const other = await app.signup();
    const since = app.clock.now().toISOString();
    const first = await other.simulate({ scenario: 'NORMAL_DELIVERY', reference: 'RED' });
    app.clock.advance(1);
    const second = await other.simulate({
      scenario: 'TWO_FAILED_ATTEMPTS_THEN_RTO',
      reference: 'RED',
    });
    app.clock.advance(1);
    const until = app.clock.now().toISOString();
    const third = await other.simulate({ scenario: 'NORMAL_DELIVERY', reference: 'BLUE' });
    await app.pass(340, 5);
    const names = new Map([
      [first.id, 'first'],
      [second.id, 'second'],
      [third.id, 'third'],
    ]);
    const find = async (query: string) =>
      (await other.get(`/shipments?${query}`)).body.data.map(({ id }: any) => names.get(id));
    expect(await find('')).toEqual(['third', 'second', 'first']);
    expect(await find('q=RED')).toEqual(['second', 'first']);
    expect(await find('q=simr')).toEqual(['second']);
    expect(await find(`q=${third.trackingNumber}`)).toEqual(['third']);
    expect(await find('q=SIM_')).toEqual([]);
    expect(await find('q=%25%25')).toEqual([]);
    expect(await find('status=DELIVERED')).toEqual(['third', 'first']);
    expect(await find('status=DELIVERED,FAILED_ATTEMPT&q=RED')).toEqual(['second', 'first']);
    expect(await find('insight=FAILED_DELIVERY')).toEqual(['second']);
    expect(await find('carrier=delhivery')).toEqual([]);
    expect(await find(`createdFrom=${since}&createdTo=${until}`)).toEqual(['second', 'first']);
    expect((await other.get('/shipments?status=LOST')).status).toBe(400);
  });

  it('AC-26.2 pages neither repeat nor skip rows, also when new ones arrive', async () => {
    const seen: string[] = [];
    let cursor = '';
    for (let page = 0; page < 10; page += 1) {
      const { body } = await shop.get(`/shipments?limit=15&q=SIMN10${cursor}`);
      seen.push(...body.data.map(({ trackingNumber }: any) => trackingNumber));
      if (page === 1) await shop.register('SIMN1099999999');
      if (!body.page.hasMore) break;
      cursor = `&cursor=${body.page.nextCursor}`;
    }
    expect(seen).toHaveLength(97);
    expect(new Set(seen).size).toBe(97);
  });

  it('AC-26.2 checks limits and cursors', async () => {
    const code = async (query: string) => {
      const { status, body } = await shop.get(`/shipments?${query}`);
      return [status, body.code];
    };
    expect(await code('limit=0')).toEqual([400, 'validation-failed']);
    expect(await code('limit=101')).toEqual([400, 'validation-failed']);
    expect((await shop.get('/shipments?limit=100')).status).toBe(200);
    const { nextCursor } = (await shop.get('/shipments?limit=1')).body.page;
    expect(await code(`limit=1&cursor=${nextCursor}&q=other`)).toEqual([400, 'invalid-cursor']);
    expect(await code('cursor=broken')).toEqual([400, 'invalid-cursor']);
  });

  describe('of a journey', () => {
    let shipment: any;

    beforeAll(async () => {
      const { id } = await shop.simulate({
        scenario: 'TWO_FAILED_ATTEMPTS_THEN_RTO',
        reference: 'Return 1',
        channel: 'POLL',
        seed: 0,
      });
      await app.pass(700, 10);
      await shop.signIn();
      await stranger.signIn();
      shipment = await shop.shipment(id);
    });

    it('AC-10.1 the timeline is complete, newest first', async () => {
      expect(shipment).toMatchObject({ status: 'RTO_DELIVERED', trackingState: 'COMPLETED' });
      expect(shipment.eventCount).toBe(12);
      expect(shipment.events[0]).toMatchObject({
        status: 'RTO_DELIVERED',
        rawStatus: 'Return delivered to sender',
        location: 'Pune, MH',
        source: 'POLL',
        mapping: { source: 'RULE', confidence: 0.9, reviewed: true },
      });
      const times = shipment.events.map(({ eventTime }: any) => eventTime);
      expect(times).toEqual([...times].sort().reverse());

      const events: any[] = [];
      let cursor = '';
      do {
        const { body } = await shop.get(`/shipments/${shipment.id}/events?limit=5${cursor}`);
        events.push(...body.data);
        cursor = body.page.hasMore ? `&cursor=${body.page.nextCursor}` : '';
      } while (cursor);
      expect(events).toEqual(shipment.events);
    });

    it('AC-10.2 the raw payload of an event is available', async () => {
      const [event] = shipment.events;
      const { body } = await shop.get(`/shipments/${shipment.id}/events/${event.id}/raw`);
      expect(body).toMatchObject({
        eventId: event.id,
        source: 'POLL',
        payload: { trackingNumber: shipment.trackingNumber },
      });
    });

    it('AC-10.3 does not exist for another workspace', async () => {
      const path = `/shipments/${shipment.id}`;
      const key = await stranger.apiKey();
      for (const token of [stranger.token, key]) {
        const answers = [
          await app.call('get', path, { token }),
          await app.call('get', `${path}/events`, { token }),
          await app.call('get', `${path}/events/${shipment.events[0].id}/raw`, { token }),
          await app.call('post', `${path}/refresh`, { token }),
          await app.call('delete', path, { token }),
        ];
        expect(answers.map(({ status }) => status)).toEqual([404, 404, 404, 404, 404]);
      }
      expect((await shop.get(path)).status).toBe(200);
      expect((await shop.get('/shipments/not-an-id')).status).toBe(404);
    });

    it('AC-25.1 the public page shows the timeline without private details', async () => {
      const { status, body } = await app.call('get', `/public/track/${shipment.publicId}`);
      expect(status).toBe(200);
      expect(body.trackingNumberMasked).not.toBe(shipment.trackingNumber);
      expect(body.trackingNumberMasked.slice(-4)).toBe(shipment.trackingNumber.slice(-4));
      expect(body.events).toHaveLength(12);
      const text = JSON.stringify(body);
      expect(text).not.toContain('door locked');
      expect(text).not.toContain('Return 1');
      expect(text).not.toContain(shipment.id);
    });

    it('AC-11.1 a refresh polls soon, but not too often', async () => {
      const refresh = () => shop.post(`/shipments/${shipment.id}/refresh`);
      expect((await refresh()).status).toBe(202);
      const again = await refresh();
      expect(again).toMatchObject({ status: 429, body: { code: 'refresh-cooldown' } });
      expect(Number(again.headers['retry-after'])).toBeGreaterThan(0);
      app.clock.advance(5);
      await app.tick();
      const polled = await shop.shipment(shipment.id);
      expect(new Date(polled.lastPolledAt)).toEqual(app.clock.now());
      expect(polled.nextPollAt).toBeNull();
      app.clock.advance(15);
      expect((await refresh()).status).toBe(202);
    });

    it('AC-11.2 AC-25.2 after deletion nothing of it is left', async () => {
      const { id, publicId, trackingNumber } = shipment;
      expect((await shop.delete(`/shipments/${id}`)).status).toBe(204);
      expect((await shop.get(`/shipments/${id}`)).status).toBe(404);
      expect((await shop.delete(`/shipments/${id}`)).status).toBe(404);
      const track = async (value: string) => {
        const { status, body } = await app.call('get', `/public/track/${value}`);
        const { requestId: _requestId, instance: _instance, ...problem } = body;
        return { status, problem };
      };
      expect(await track(publicId)).toEqual(await track('A'.repeat(22)));
      expect((await track(publicId)).status).toBe(404);
      expect(await app.prisma.trackingEvent.count({ where: { shipmentId: id } })).toBe(0);
      const renewed = await shop.register(trackingNumber);
      expect(renewed.id).not.toBe(id);
      expect(renewed.publicId).not.toBe(publicId);
    });
  });

  it('stops at the quota of the workspace', async () => {
    const other = await app.signup();
    await app.prisma.shipment.createMany({
      data: Array.from({ length: 999 }, (_, index) => ({
        id: `01900000-0000-7000-8000-${String(index).padStart(12, '0')}`,
        tenantId: other.tenantId,
        carrierCode: 'simulator',
        trackingNumber: `SIMN3${String(index).padStart(9, '0')}`,
        publicId: `quota-${String(index).padStart(16, '0')}`,
        createdAt: app.clock.now(),
      })),
    });
    await other.register('SIMN4000000000');
    expect(await other.post('/shipments', { trackingNumber: 'SIMN4000000001' })).toMatchObject({
      status: 409,
      body: { code: 'quota-exceeded' },
    });
    expect((await other.post('/shipments', { trackingNumber: 'SIMN4000000000' })).status).toBe(200);
  });
});
