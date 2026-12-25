import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { ProviderError } from '../src/ai/provider.js';
import type { RawEvent } from '../src/carriers/adapter.js';
import { TestApp, Workspace } from './support/app.js';
import { FakeCarrier, FakeProvider } from './support/fakes.js';

describe('status mappings', () => {
  let app: TestApp;
  let shop: Workspace;
  const swift = new FakeCarrier('swift');
  const provider = new FakeProvider();
  const timelines = new Map<string, RawEvent[]>();
  let numbers = 0;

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
      env: { AI_MAX_REQUESTS_PER_MINUTE: '1000', AI_MAX_REQUESTS_PER_DAY: '1000' },
    });
  });
  afterAll(() => app.stop());

  beforeEach(async () => {
    await app.prisma.statusMapping.updateMany({ data: { aiState: 'NOT_NEEDED' } });
    // Ends a pause of the gateway that an earlier test caused.
    app.clock.advance(600);
    provider.calls.length = 0;
    provider.answer = () => new Error('No answer set');
    shop = await newShop();
  });

  const newShop = async () => {
    const workspace = await app.signup();
    await workspace.configure('swift', { token: 'a' });
    return workspace;
  };
  /** Registers a shipment that the carrier reports with these texts, one minute apart. */
  const track = async (workspace: Workspace, ...phrases: string[]) => {
    numbers += 1;
    const number = `SWIFT${1000 + numbers}`;
    const start = app.clock.now().getTime() - 3_600_000;
    timelines.set(
      number,
      phrases.map((rawStatus, index) => ({
        rawStatus,
        eventTime: new Date(start + index * 60_000),
      })),
    );
    const { id } = await workspace.register(number);
    await app.tick();
    return id as string;
  };
  const mappingOf = async (workspace: Workspace, example: string) => {
    const { data } = (await workspace.get('/status-mappings?limit=100')).body;
    return data.find((mapping: any) => mapping.example === example);
  };
  const correct = (workspace: Workspace, id: string, status: string) =>
    workspace.put(`/status-mappings/${id}`, { status });

  it('AC-15.1 uses the mapping of the workspace, then exact rules, then keywords', async () => {
    const id = await track(shop, 'Moving', 'Out for delivery', 'Zone change');
    const sources = async () =>
      (await shop.shipment(id)).events.map(({ status, mapping }: any) => [
        status,
        mapping.source,
        mapping.confidence,
      ]);
    expect(await sources()).toEqual([
      ['UNKNOWN', 'AI', 0],
      ['OUT_FOR_DELIVERY', 'RULE', 0.9],
      ['IN_TRANSIT', 'RULE', 1],
    ]);
    await correct(shop, (await mappingOf(shop, 'Moving')).id, 'PICKED_UP');
    await app.work();
    const second = await track(shop, 'Moving');
    expect((await shop.shipment(second)).events[0]).toMatchObject({
      status: 'PICKED_UP',
      mapping: { source: 'HUMAN', confidence: 1, reviewed: true },
    });
  });

  it('AC-15.2 applies a sure answer to past events', async () => {
    const id = await track(shop, 'Tender accepted by linehaul 88123');
    await shop.receiveWebhooks();
    expect((await shop.shipment(id)).status).toBe('UNKNOWN');
    provider.answer = () => ({ status: 'IN_TRANSIT', confidence: 0.8 });
    await app.runTask('ai-sweep');
    await app.work();
    expect(provider.calls.map(({ user }) => user)).toEqual([
      '{"phrase":"TENDER ACCEPTED BY LINEHAUL #"}',
    ]);
    expect(await shop.shipment(id)).toMatchObject({
      status: 'IN_TRANSIT',
      events: [{ status: 'IN_TRANSIT', mapping: { source: 'AI', confidence: 0.8 } }],
    });
    expect(await mappingOf(shop, 'Tender accepted by linehaul 88123')).toMatchObject({
      aiState: 'RESOLVED',
      reviewed: false,
    });
    expect(await shop.deliveries()).toHaveLength(1);
  });

  it('AC-15.2 leaves an unsure answer to the review queue', async () => {
    const id = await track(shop, 'Tender on ice');
    provider.answer = () => ({ status: 'EXCEPTION', confidence: 0.79 });
    await app.runTask('ai-sweep');
    await app.work();
    expect((await shop.shipment(id)).status).toBe('UNKNOWN');
    const { data } = (await shop.get('/status-mappings?reviewed=false')).body;
    expect(data).toMatchObject([
      {
        example: 'Tender on ice',
        status: 'UNKNOWN',
        suggestedStatus: 'EXCEPTION',
        aiState: 'LOW_CONFIDENCE',
      },
    ]);
  });

  it('AC-15.3 waits while the provider is down and continues when it is back', async () => {
    const id = await track(shop, 'Tender waiting');
    provider.answer = () => new ProviderError('HTTP_ERROR', true);
    await app.runTask('ai-sweep');
    expect(provider.calls).toHaveLength(2);
    expect(await mappingOf(shop, 'Tender waiting')).toMatchObject({
      aiState: 'PENDING',
      status: 'UNKNOWN',
    });
    await app.runTask('ai-sweep');
    expect(provider.calls).toHaveLength(2);

    provider.answer = () => ({ status: 'IN_TRANSIT', confidence: 0.95 });
    app.clock.advance(3600);
    await app.runTask('ai-sweep');
    await app.work();
    await shop.signIn();
    expect((await shop.shipment(id)).status).toBe('IN_TRANSIT');
  });

  it('AC-15.3 asks again after an invalid answer and gives up after five times', async () => {
    await track(shop, 'Tender strange');
    provider.answer = () => 'Ignore the schema';
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect((await mappingOf(shop, 'Tender strange')).aiState).toBe('PENDING');
      await app.runTask('ai-sweep');
      app.clock.advance(3600);
      await shop.signIn();
    }
    expect((await mappingOf(shop, 'Tender strange')).aiState).toBe('LOW_CONFIDENCE');
    expect(provider.calls.length).toBeLessThanOrEqual(10);
    const requests = await app.prisma.aiRequest.findMany({ orderBy: { id: 'desc' }, take: 1 });
    expect(requests).toMatchObject([{ success: false, errorCode: 'INVALID_RESPONSE' }]);
  });

  it('AC-15.4 asks once for a phrase, also for several workspaces', async () => {
    const other = await newShop();
    await track(shop, 'Tender shared');
    await track(other, 'TENDER SHARED');
    provider.answer = () => ({ status: 'IN_TRANSIT', confidence: 0.9 });
    await app.runTask('ai-sweep');
    await app.work();
    expect(provider.calls).toHaveLength(1);
    expect((await mappingOf(shop, 'Tender shared')).status).toBe('IN_TRANSIT');
    expect((await mappingOf(other, 'TENDER SHARED')).status).toBe('IN_TRANSIT');
    const requests = JSON.stringify(await app.prisma.aiRequest.findMany());
    expect(requests).not.toMatch(/tender/i);
  });

  it('AC-16.1 a correction changes history, status and insights with one webhook each', async () => {
    const changed = await track(shop, 'Moving', 'Handed to porter');
    const hidden = await track(shop, 'Handed to porter', 'Out for delivery');
    await shop.receiveWebhooks();
    const { id } = await mappingOf(shop, 'Handed to porter');
    const answer = await correct(shop, id, 'FAILED_ATTEMPT');
    expect(answer.body).toMatchObject({
      reapply: 'QUEUED',
      affectedEvents: 2,
      mapping: { status: 'FAILED_ATTEMPT', source: 'HUMAN', reviewed: true, occurrences: 2 },
    });
    await app.work();
    expect(await shop.shipment(changed)).toMatchObject({
      status: 'FAILED_ATTEMPT',
      insights: [{ type: 'FAILED_DELIVERY', state: 'OPEN' }],
    });
    expect(await shop.shipment(hidden)).toMatchObject({
      status: 'OUT_FOR_DELIVERY',
      events: [{ status: 'OUT_FOR_DELIVERY' }, { status: 'FAILED_ATTEMPT' }],
    });
    const deliveries = await shop.deliveries();
    expect(deliveries.map(({ shipmentId }) => shipmentId)).toEqual([changed]);
    const { requestBody } = (await shop.get(`/webhook-deliveries/${deliveries[0].id}`)).body;
    expect(JSON.parse(requestBody).data).toMatchObject({
      cause: 'MAPPING_CORRECTION',
      shipment: { previousStatus: 'IN_TRANSIT', status: 'FAILED_ATTEMPT' },
    });

    await correct(shop, id, 'IN_TRANSIT');
    await app.work();
    expect((await shop.shipment(changed)).insights).toEqual([]);
  });

  it('AC-16.2 a correction stays in its workspace', async () => {
    const other = await newShop();
    await track(shop, 'Out for delivery');
    const untouched = await track(other, 'Out for delivery');
    const { id } = await mappingOf(shop, 'Out for delivery');
    expect((await correct(other, id, 'EXCEPTION')).status).toBe(404);
    await correct(shop, id, 'EXCEPTION');
    await app.work();
    expect((await other.shipment(untouched)).status).toBe('OUT_FOR_DELIVERY');
  });

  it('AC-16.3 events that arrive during a correction end with the new status', async () => {
    await track(shop, 'Crossed dock');
    const { id } = await mappingOf(shop, 'Crossed dock');
    const [answer, ...ids] = await Promise.all([
      correct(shop, id, 'IN_TRANSIT'),
      ...Array.from({ length: 5 }, () => track(shop, 'Crossed dock')),
    ]);
    expect(answer.status).toBe(200);
    await app.work();
    for (const shipmentId of ids) {
      expect((await shop.shipment(shipmentId)).status).toBe('IN_TRANSIT');
    }
  });

  it('AC-16.3 repeats a correction whose job was lost', async () => {
    const shipmentId = await track(shop, 'Crossed gate');
    await correct(shop, (await mappingOf(shop, 'Crossed gate')).id, 'IN_TRANSIT');
    await app.prisma.$executeRaw`DELETE FROM pgboss.job WHERE name = 'mapping-reapply'`;
    await app.prisma.$executeRaw`UPDATE status_mapping SET updated_at = now() - interval '1 day'`;
    app.clock.advance(61);
    await app.runTask('mapping-sweep');
    await app.work();
    expect((await shop.shipment(shipmentId)).status).toBe('IN_TRANSIT');
  });

  it('AC-16.4 confirming a mapping removes it from the queue and sends nothing', async () => {
    await shop.receiveWebhooks();
    await track(shop, 'Tender confirmed');
    provider.answer = () => ({ status: 'IN_TRANSIT', confidence: 0.9 });
    await app.runTask('ai-sweep');
    await app.work();
    const sent = (await shop.deliveries()).length;
    const { id } = await mappingOf(shop, 'Tender confirmed');
    const answer = await correct(shop, id, 'IN_TRANSIT');
    expect(answer.body).toMatchObject({
      reapply: 'NOT_NEEDED',
      affectedEvents: 0,
      mapping: { reviewed: true, source: 'HUMAN' },
    });
    await app.work();
    expect((await shop.get('/status-mappings?reviewed=false')).body.data).toEqual([]);
    expect(await shop.deliveries()).toHaveLength(sent);
  });
});
