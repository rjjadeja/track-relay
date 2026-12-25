import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { planReports } from '../src/simulator/journey.js';
import { SCENARIOS } from '../src/simulator/scripts.js';
import { TestApp, Workspace } from './support/app.js';

const NORMAL = [
  'INFO_RECEIVED',
  'PICKED_UP',
  'IN_TRANSIT',
  'IN_TRANSIT',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];
const TIMELINES: Record<string, string[]> = {
  NORMAL_DELIVERY: NORMAL,
  DELAYED_IN_TRANSIT: [
    'INFO_RECEIVED',
    'PICKED_UP',
    'IN_TRANSIT',
    'IN_TRANSIT',
    'EXCEPTION',
    'UNKNOWN',
    'IN_TRANSIT',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
  ],
  TWO_FAILED_ATTEMPTS_THEN_RTO: [
    'INFO_RECEIVED',
    'PICKED_UP',
    'IN_TRANSIT',
    'IN_TRANSIT',
    'IN_TRANSIT',
    'OUT_FOR_DELIVERY',
    'FAILED_ATTEMPT',
    'OUT_FOR_DELIVERY',
    'FAILED_ATTEMPT',
    'RTO_INITIATED',
    'RTO_INITIATED',
    'RTO_DELIVERED',
  ],
  STUCK_NO_UPDATES: ['INFO_RECEIVED', 'PICKED_UP', 'IN_TRANSIT', 'IN_TRANSIT'],
  DUPLICATE_AND_OUT_OF_ORDER: NORMAL,
};

describe('simulator', () => {
  let app: TestApp;
  let shop: Workspace;

  beforeAll(async () => {
    app = await TestApp.start();
    shop = await app.signup();
  });
  afterAll(() => app.stop());

  it('lists the scenarios', async () => {
    const { data } = (await shop.get('/simulator/scenarios')).body;
    expect(data.map(({ code }: any) => code)).toEqual(SCENARIOS.map(({ code }) => code));
  });

  it.each(['POLL', 'WEBHOOK', 'BOTH'])(
    'AC-24.1 AC-24.3 every scenario runs to its end over %s',
    async (channel) => {
      await shop.signIn();
      const started = await Promise.all(
        SCENARIOS.map(({ code }) => shop.simulate({ scenario: code, channel, seed: 0 })),
      );
      await app.pass(660, 5);
      if (channel === 'POLL') {
        // Polling ends with the delivery. A refresh fetches what the carrier reported later.
        await Promise.all(started.map(({ id }) => shop.post(`/shipments/${id}/refresh`)));
        await app.tick();
      }
      for (const [index, { code, finalStatus }] of SCENARIOS.entries()) {
        const { status, events } = await shop.shipment(started[index].id);
        expect([code, status]).toEqual([code, finalStatus]);
        const timeline = events.map((event: any) => event.status).reverse();
        expect([code, timeline]).toEqual([code, TIMELINES[code]]);
      }
    },
  );

  it('AC-22.1 the remarks of the return journey are classified by rules', async () => {
    await shop.signIn();
    const { id } = await shop.simulate({ scenario: 'TWO_FAILED_ATTEMPTS_THEN_RTO', seed: 0 });
    await app.pass(425, 5);
    const { insights, openInsights } = await shop.shipment(id);
    expect(openInsights).toEqual(['FAILED_DELIVERY']);
    const found = insights.map(({ category, suggestedAction, explanationSource }: any) => [
      category,
      suggestedAction,
      explanationSource,
    ]);
    expect(found).toEqual(
      expect.arrayContaining([
        ['CUSTOMER_UNAVAILABLE', 'CONTACT_CUSTOMER_AND_REATTEMPT', 'RULE'],
        ['ADDRESS_ISSUE', 'CONFIRM_ADDRESS_WITH_CUSTOMER', 'RULE'],
      ]),
    );
    expect(found).toHaveLength(2);
  });

  it('AC-21.1 a silent journey is flagged in journey time', async () => {
    await shop.signIn();
    const { id } = await shop.simulate({ scenario: 'STUCK_NO_UPDATES', seed: 0 });
    // 20 hours of journey, then 72 hours of silence at 5 seconds an hour.
    await app.pass(450, 10);
    await app.runTask('stuck-scan');
    expect((await shop.shipment(id)).openInsights).toEqual([]);
    await app.pass(30, 10);
    await app.runTask('stuck-scan');
    expect((await shop.shipment(id)).openInsights).toEqual(['STUCK']);
  });

  it('AC-24.2 the same seed gives the same journey', async () => {
    await shop.signIn();
    const journeys = [];
    for (let run = 0; run < 2; run += 1) {
      const { trackingNumber } = await shop.simulate({ scenario: 'NORMAL_DELIVERY', seed: 42 });
      const journey = await app.prisma.simulatorJourney.findUniqueOrThrow({
        where: { trackingNumber },
      });
      journeys.push(planReports(journey).map(({ occurredAt }) => +occurredAt - +journey.startedAt));
      app.clock.advance(7);
    }
    expect(journeys[0]).toEqual(journeys[1]);
    expect(journeys[0]![1]).toBe(20_808);
  });

  it('starts several journeys within the quota', async () => {
    const other = await app.signup();
    const start = (count: number) =>
      other.post('/simulator/shipments', { scenario: 'NORMAL_DELIVERY', count });
    expect((await start(11)).status).toBe(400);
    for (let request = 0; request < 5; request += 1) {
      expect((await start(10)).body.data).toHaveLength(10);
    }
    expect(await start(1)).toMatchObject({ status: 409, body: { code: 'quota-exceeded' } });
  });
});
