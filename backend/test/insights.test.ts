import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { RawEvent } from '../src/carriers/adapter.js';
import { TestApp, Workspace } from './support/app.js';
import { FakeCarrier, FakeProvider } from './support/fakes.js';

const HOUR = 3600;

describe('insights', () => {
  let app: TestApp;
  let shop: Workspace;
  let numbers = 0;
  const swift = new FakeCarrier('swift');
  const provider = new FakeProvider();
  const timelines = new Map<string, RawEvent[]>();

  beforeAll(async () => {
    swift.answer = (wanted) =>
      Promise.resolve(
        wanted.map((trackingNumber) => ({
          trackingNumber,
          found: true,
          events: timelines.get(trackingNumber) ?? [],
          raw: null,
        })),
      );
    app = await TestApp.start({
      carriers: [() => swift],
      provider,
      env: { AI_MAX_REQUESTS_PER_MINUTE: '1000' },
    });
    shop = await newShop();
  });
  afterAll(() => app.stop());

  const newShop = async () => {
    const workspace = await app.signup();
    await workspace.configure('swift', { token: 'a' });
    return workspace;
  };
  const hoursAgo = (hours: number) => new Date(app.clock.now().getTime() - hours * HOUR * 1000);
  const event = (rawStatus: string, hours: number, remark?: string): RawEvent => ({
    rawStatus,
    eventTime: hoursAgo(hours),
    remark,
  });
  const track = async (workspace: Workspace, ...events: RawEvent[]) => {
    numbers += 1;
    const number = `SWIFT${1000 + numbers}`;
    timelines.set(number, events);
    const { id } = await workspace.register(number);
    await app.tick();
    return { id: id as string, number };
  };
  const addEvent = async (shipment: { id: string; number: string }, added: RawEvent) => {
    timelines.get(shipment.number)!.push(added);
    await shop.post(`/shipments/${shipment.id}/refresh`);
    await app.tick();
  };
  const stuck = async (workspace = shop) =>
    (await workspace.get('/insights/stuck?state=OPEN')).body.data;

  it('AC-21.1 uses the default limit while there is little history', async () => {
    const other = await newShop();
    const late = await track(other, event('Moving', 73));
    await track(other, event('Moving', 71));
    await track(other, event('Handed', 500));
    await track(other);
    await app.runTask('stuck-scan');
    const insights = await stuck(other);
    expect(insights).toHaveLength(1);
    expect(insights[0]).toMatchObject({
      shipment: { id: late.id, openInsights: ['STUCK'] },
      insight: {
        silenceSeconds: 73 * HOUR,
        thresholdSeconds: 72 * HOUR,
        explanation: 'No update for 73 hours since "Moving". The usual limit is 72 hours.',
        explanationSource: 'TEMPLATE',
      },
    });
  });

  it('AC-21.2 flags once, sends one webhook, and a new event resolves it', async () => {
    await shop.receiveWebhooks(['shipment.status_changed', 'shipment.stuck']);
    const shipment = await track(shop, event('Moving', 80));
    await app.runTask('stuck-scan');
    await app.runTask('stuck-scan');
    await app.work();
    expect(await stuck()).toHaveLength(1);
    const deliveries = await shop.deliveries(`&shipmentId=${shipment.id}`);
    expect(deliveries.map(({ eventType }) => eventType).sort()).toEqual([
      'shipment.status_changed',
      'shipment.stuck',
    ]);
    const message = deliveries.find(({ eventType }) => eventType === 'shipment.stuck');
    const { requestBody } = (await shop.get(`/webhook-deliveries/${message.id}`)).body;
    expect(JSON.parse(requestBody).data).toMatchObject({
      shipment: { id: shipment.id, status: 'IN_TRANSIT' },
      insight: { silenceSeconds: 80 * HOUR, thresholdSeconds: 72 * HOUR },
    });

    await addEvent(shipment, event('Moving', 1));
    expect(await stuck()).toEqual([]);
    const resolved = (await shop.get('/insights/stuck?state=RESOLVED')).body.data;
    expect(resolved[0].insight.resolvedAt).not.toBeNull();
    await app.runTask('stuck-scan');
    expect(await stuck()).toEqual([]);
  });

  it('AC-21.3 a valid model answer replaces the template', async () => {
    const other = await newShop();
    await track(other, event('Moving', 100));
    await app.runTask('stuck-scan');
    provider.answer = () => ({ explanation: 'The parcel has been silent for 999 hours now.' });
    await app.runTask('ai-sweep');
    expect((await stuck(other))[0].insight).toMatchObject({
      explanationSource: 'TEMPLATE',
      classificationPending: false,
    });

    provider.answer = () => ({
      explanation: 'It last moved 100 hours ago, although 72 hours are usual.',
    });
    app.clock.advance(300);
    await app.runTask('ai-sweep');
    const [{ insight }] = await stuck(other);
    expect(insight).toMatchObject({
      explanationSource: 'AI',
      explanation: 'It last moved 100 hours ago, although 72 hours are usual.',
    });
    await shop.signIn();
  });

  it('AC-21.1 uses the 95th percentile once there are 20 samples', async () => {
    const other = await newShop();
    // Gaps of 1 to 20 hours, so 95 percent are within 19.05 hours.
    for (let gap = 1; gap <= 20; gap += 1) {
      await track(other, event('Handed to linehaul in transit', 50), event('Handed', 50 - gap));
    }
    await app.prisma.transitStat.deleteMany();
    await app.runTask('transit-stats');
    const stat = await app.prisma.transitStat.findUniqueOrThrow({
      where: { carrierCode_status: { carrierCode: 'swift', status: 'IN_TRANSIT' } },
    });
    expect(stat.sampleCount).toBeGreaterThanOrEqual(20);
    const threshold = stat.p95Seconds / HOUR;
    const late = await track(other, event('Moving', threshold + 1));
    await track(other, event('Moving', threshold - 1));
    await app.runTask('stuck-scan');
    const insights = await stuck(other);
    expect(insights.map(({ shipment }: any) => shipment.id)).toEqual([late.id]);
    expect(insights[0].insight.explanation).toContain('95 percent of shipments move on within');
  });

  it('AC-22.2 classifies an unclear remark when the model answers', async () => {
    const other = await newShop();
    provider.answer = () => new Error('down');
    app.clock.advance(600);
    await other.signIn();
    const { id } = await track(other, event('Undelivered', 2, 'Gate pass 4455667 was missing'));
    const list = async (query = '') =>
      (await other.get(`/insights/failed-deliveries?state=OPEN${query}`)).body.data;
    expect(await list()).toMatchObject([
      {
        shipment: { id },
        insight: {
          category: 'OTHER',
          suggestedAction: 'REVIEW_REMARK_MANUALLY',
          classificationPending: true,
          remark: 'Gate pass 4455667 was missing',
        },
      },
    ]);
    await app.prisma.statusMapping.updateMany({ data: { aiState: 'NOT_NEEDED' } });
    await app.prisma.shipmentInsight.updateMany({
      where: { type: 'STUCK' },
      data: { aiState: 'NOT_NEEDED' },
    });
    provider.calls.length = 0;
    provider.answer = () => ({ category: 'ADDRESS_ISSUE', confidence: 0.7 });
    await app.runTask('ai-sweep');
    expect(provider.calls.map(({ user }) => user)).toEqual([
      '{"remark":"Gate pass # was missing"}',
    ]);
    expect(await list('&category=ADDRESS_ISSUE')).toMatchObject([
      {
        insight: {
          suggestedAction: 'CONFIRM_ADDRESS_WITH_CUSTOMER',
          classificationPending: false,
          explanationSource: 'AI',
        },
      },
    ]);
    expect(await list('&category=OTHER')).toEqual([]);
  });

  it('AC-23.1 counts and rates match the stored shipments', async () => {
    const other = await newShop();
    await track(other, event('Moving', 30), event('Handed', 6));
    await track(other, event('Moving', 30), event('Undelivered', 20), event('Handed', 18));
    await track(other, event('Moving', 5));
    await track(other, event('Zzz', 5));
    await track(other, event('Return delivered to sender', 5));
    const summary = (await other.get('/insights/summary')).body;
    expect(summary).toMatchObject({
      totalShipments: 5,
      activeShipments: 2,
      deliveredLast7Days: 2,
      openStuck: 0,
      openFailedDeliveries: 0,
      mappingsToReview: 1,
      failedWebhookDeliveriesLast24h: 0,
    });
    const counts = Object.fromEntries(
      summary.byStatus.map(({ status, count }: any) => [status, count]),
    );
    expect(counts).toMatchObject({ DELIVERED: 2, IN_TRANSIT: 1, UNKNOWN: 1, RTO_DELIVERED: 1 });

    const report = (await other.get('/insights/carrier-performance?periodDays=7')).body;
    const row = report.carriers.find(({ carrier }: any) => carrier.code === 'swift');
    expect(row).toMatchObject({ shipments: 5, delivered: 2, returned: 1, inProgress: 2 });
    expect(row.deliveredRate).toBeCloseTo(2 / 3, 2);
    expect((await other.get('/insights/carrier-performance?periodDays=8')).status).toBe(400);
  });

  it('AC-23.1 rates are null without data', async () => {
    const other = await newShop();
    await track(other, event('Moving', 1));
    const report = (await other.get('/insights/carrier-performance?periodDays=30')).body;
    const row = report.carriers.find(({ carrier }: any) => carrier.code === 'swift');
    expect(row).toMatchObject({
      shipments: 1,
      deliveredRate: null,
      medianTransitHours: null,
      p95TransitHours: null,
    });
  });
});
