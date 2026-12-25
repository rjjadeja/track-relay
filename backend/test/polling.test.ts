import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { CarrierError, type CarrierErrorKind } from '../src/carriers/adapter.js';
import { PollDispatcher } from '../src/ingestion/poll-dispatcher.service.js';
import { TestApp, Workspace } from './support/app.js';
import { FakeCarrier } from './support/fakes.js';

const MINUTE = 60;

describe('polling', () => {
  let app: TestApp;
  let shop: Workspace;
  const broken = new FakeCarrier('broken');
  const healthy = new FakeCarrier('healthy');
  const working = broken.answer;

  beforeAll(async () => {
    app = await TestApp.start({ carriers: [() => broken, () => healthy] });
  });
  afterAll(() => app.stop());

  beforeEach(async () => {
    await app.prisma.shipment.deleteMany();
    await app.prisma.carrierRuntime.updateMany({
      data: { circuit: 'CLOSED', consecutiveFailures: 0, openCount: 0, openUntil: null },
    });
    shop = await app.signup();
    await shop.configure('broken', { token: 'a' });
    await shop.configure('healthy', { token: 'a' });
    broken.answer = working;
    broken.calls.length = 0;
    healthy.calls.length = 0;
  });

  const fail = (kind: CarrierErrorKind, retryAfter?: number) => {
    broken.answer = () => Promise.reject(new CarrierError(kind, kind, retryAfter));
  };
  const secondsUntilPoll = async (id: string) => {
    const { nextPollAt } = await app.prisma.shipment.findUniqueOrThrow({ where: { id } });
    return (nextPollAt!.getTime() - app.clock.now().getTime()) / 1000;
  };
  const circuit = (carrierCode: string) =>
    app.prisma.carrierRuntime.findUniqueOrThrow({ where: { carrierCode } });

  it('AC-12.2 two dispatchers at the same time poll each shipment once', async () => {
    for (let index = 0; index < 25; index += 1) await shop.register(`HEALTHY${100 + index}`);
    const dispatcher = app.nest.get(PollDispatcher);
    const claimed = await Promise.all([
      dispatcher.dispatch(),
      dispatcher.dispatch(),
      dispatcher.dispatch(),
    ]);
    expect(claimed.reduce((sum, count) => sum + count)).toBe(25);
    await app.work();
    const polled = healthy.calls.flatMap(({ numbers }) => numbers);
    expect(polled).toHaveLength(25);
    expect(new Set(polled).size).toBe(25);
    expect(healthy.calls.every(({ numbers }) => numbers.length <= 10)).toBe(true);
  });

  it('AC-12.2 a poll whose worker was lost is repeated after the lease', async () => {
    const { id } = await shop.register('HEALTHY200');
    await app.runTask('poll-dispatch');
    await app.prisma.$executeRaw`DELETE FROM pgboss.job WHERE name = 'poll-batch'`;
    app.clock.advance(119);
    await app.tick();
    expect(healthy.calls).toHaveLength(0);
    app.clock.advance(2);
    await app.tick();
    expect(healthy.calls).toHaveLength(1);
    expect((await shop.shipment(id)).lastPolledAt).not.toBeNull();
  });

  it('AC-12.1 waits longer while nothing changes', async () => {
    const { id } = await shop.register('HEALTHY300');
    await app.tick();
    const first = await secondsUntilPoll(id);
    app.clock.advance(first);
    await app.tick();
    const second = await secondsUntilPoll(id);
    // Two hours, then 1.5 and 2.25 times as long, each with ten percent of spread.
    expect(first / (3 * 3600)).toBeGreaterThanOrEqual(0.899);
    expect(first / (3 * 3600)).toBeLessThanOrEqual(1.101);
    expect(second / (4.5 * 3600)).toBeGreaterThanOrEqual(0.899);
    expect(second / (4.5 * 3600)).toBeLessThanOrEqual(1.101);
  });

  it('AC-12.1 a silent shipment is not polled for ever', async () => {
    const { id } = await shop.register('HEALTHY301');
    app.clock.advance(31 * 86_400);
    await shop.signIn();
    await app.tick();
    expect(await shop.shipment(id)).toMatchObject({ trackingState: 'STALE', nextPollAt: null });
  });

  it.each(['HTTP_5XX', 'TIMEOUT', 'NETWORK', 'MALFORMED'] as const)(
    'AC-12.3 %s increases the delay and keeps the shipment',
    async (kind) => {
      const { id } = await shop.register('BROKEN1');
      fail(kind);
      for (const [failures, minutes] of [
        [1, 5],
        [2, 10],
        [3, 20],
      ] as const) {
        await app.tick();
        const { pollFailures } = await shop.shipment(id);
        const delay = await secondsUntilPoll(id);
        expect(pollFailures).toBe(failures);
        expect(delay).toBeGreaterThanOrEqual(minutes * MINUTE * 0.899);
        expect(delay).toBeLessThanOrEqual(minutes * MINUTE * 1.101);
        app.clock.advance(delay);
        await shop.signIn();
      }
      broken.answer = working;
      await app.tick();
      expect((await shop.shipment(id)).pollFailures).toBe(0);
      expect((await circuit('broken')).consecutiveFailures).toBe(0);
    },
  );

  it('AC-12.3 five failed calls open the circuit of that carrier only', async () => {
    const { id } = await shop.register('BROKEN1');
    fail('HTTP_5XX');
    for (let failure = 0; failure < 5; failure += 1) {
      await app.tick();
      app.clock.advance(await secondsUntilPoll(id));
    }
    await shop.signIn();
    expect(await circuit('broken')).toMatchObject({ circuit: 'OPEN', lastError: 'HTTP_5XX' });
    expect(broken.calls).toHaveLength(5);

    // The pause of a minute is over by now, so make it start again.
    await app.prisma.carrierRuntime.update({
      where: { carrierCode: 'broken' },
      data: { openUntil: new Date(app.clock.now().getTime() + 60_000) },
    });
    await shop.register('BROKEN2');
    await shop.register('HEALTHY400');
    await app.tick();
    expect(broken.calls).toHaveLength(5);
    expect(healthy.calls).toHaveLength(1);
    expect((await shop.shipment(id)).trackingState).toBe('CARRIER_PAUSED');
    const { data } = (await shop.get('/carriers')).body;
    expect(data.find(({ code }: any) => code === 'broken')).toMatchObject({ health: 'PAUSED' });

    app.clock.advance(MINUTE);
    await app.tick();
    expect(broken.calls).toHaveLength(6);
    const reopened = await circuit('broken');
    expect(reopened).toMatchObject({ circuit: 'OPEN', openCount: 2 });
    expect(reopened.openUntil).toEqual(new Date(app.clock.now().getTime() + 120_000));

    broken.answer = working;
    app.clock.advance(2 * MINUTE);
    await app.tick();
    expect(broken.calls.at(-1)?.numbers).toHaveLength(1);
    expect(await circuit('broken')).toMatchObject({
      circuit: 'CLOSED',
      openCount: 0,
      consecutiveFailures: 0,
    });
  });

  it('AC-12.3 without a due shipment the next real call decides', async () => {
    await app.prisma.carrierRuntime.update({
      where: { carrierCode: 'broken' },
      data: { circuit: 'OPEN', openCount: 1, openUntil: app.clock.now() },
    });
    await app.tick();
    expect(await circuit('broken')).toMatchObject({ circuit: 'CLOSED', consecutiveFailures: 4 });
    await shop.register('BROKEN1');
    fail('TIMEOUT');
    await app.tick();
    expect((await circuit('broken')).circuit).toBe('OPEN');
  });

  it('AC-12.4 waits as long as the carrier asks and counts no failure', async () => {
    const { id } = await shop.register('BROKEN1');
    fail('RATE_LIMITED', 300);
    await app.tick();
    expect(await secondsUntilPoll(id)).toBeGreaterThanOrEqual(300);
    expect(await secondsUntilPoll(id)).toBeLessThanOrEqual(310);
    expect((await shop.shipment(id)).pollFailures).toBe(0);
    expect((await circuit('broken')).consecutiveFailures).toBe(0);

    broken.answer = working;
    const second = await shop.register('BROKEN2');
    app.clock.advance(200);
    await app.tick();
    expect(broken.calls).toHaveLength(1);
    expect(await secondsUntilPoll(second.id)).toBeGreaterThanOrEqual(100);
    app.clock.advance(111);
    await app.tick();
    expect(broken.calls.flatMap(({ numbers }) => numbers)).toHaveLength(3);
  });

  it('respects the call rate of an account', async () => {
    const [account] = await app.prisma.carrierAccount.findMany({
      where: { tenantId: shop.tenantId, carrierCode: 'healthy' },
    });
    await app.prisma.rateBucket.create({
      data: { key: `account:${account!.id}`, tokens: 0, refilledAt: app.clock.now() },
    });
    const { id } = await shop.register('HEALTHY500');
    await app.tick();
    expect(healthy.calls).toHaveLength(0);
    expect(await secondsUntilPoll(id)).toBeGreaterThan(0);
    app.clock.advance(11);
    await app.tick();
    expect(healthy.calls).toHaveLength(1);
  });

  it('skips events that cannot be read and keeps the others', async () => {
    healthy.answer = (numbers) =>
      Promise.resolve(
        numbers.map((trackingNumber) => ({
          trackingNumber,
          found: true,
          events: [
            { rawStatus: 'Moving', eventTime: new Date('2026-01-15T10:00:00Z') },
            { rawStatus: 'Moving', eventTime: new Date('soon') },
          ],
          raw: { Name: 'A Person', note: 'kept' },
        })),
      );
    const { id } = await shop.register('HEALTHY600');
    await app.tick();
    healthy.answer = working;
    const { events } = await shop.shipment(id);
    expect(events).toHaveLength(1);
    const { body } = await shop.get(`/shipments/${id}/events/${events[0].id}/raw`);
    expect(body.payload).toEqual({ Name: '[removed]', note: 'kept' });
    const payload = await app.prisma.rawPayload.findFirstOrThrow({ where: { shipmentId: id } });
    expect(payload.error).toContain('without a readable time');
  });
});
