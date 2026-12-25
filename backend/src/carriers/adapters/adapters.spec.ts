import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import nock from 'nock';
import { FakeClock } from '../../../test/support/fakes.js';
import { signWebhook } from '../../common/webhook-signature.js';
import type { JourneyStep } from '../adapter.js';
import { CarrierHttp } from '../carrier-http.js';
import { CarriersService } from '../carriers.service.js';
import { parseIndiaTime } from '../india-time.js';
import { ADAPTERS, CarrierRegistry } from '../registry.js';

const clock = new FakeClock(new Date('2026-01-20T00:00:00Z'));
const journeys = new Map<string, JourneyStep[]>();
const registry = new CarrierRegistry(ADAPTERS, {
  http: new CarrierHttp(),
  clock,
  journeys: { report: () => Promise.resolve(journeys) },
});

beforeAll(() => nock.disableNetConnect());
// Files of the same worker share the patched http module.
afterAll(() => {
  nock.enableNetConnect();
  nock.restore();
});
afterEach(() => {
  expect(nock.pendingMocks()).toEqual([]);
  nock.cleanAll();
});

describe('Delhivery', () => {
  const adapter = registry.get('delhivery');
  const credentials = { apiToken: 'token-1', webhookToken: 'hook-1' };
  const api = () => nock('https://track.delhivery.com').get('/api/v1/packages/json/');
  const scan = (ScanType: string, Scan: string, ScanDateTime: string, extra = {}) => ({
    ScanDetail: { ScanType, Scan, ScanDateTime, ...extra },
  });

  it('reads the scans of several parcels', async () => {
    api()
      .query({ waybill: '12345678901,99999999999', token: 'token-1' })
      .reply(200, {
        ShipmentData: [
          {
            Shipment: {
              AWB: 12345678901,
              ReferenceNo: 'A-1',
              Scans: [
                scan('UD', 'Manifested', '2026-01-15T10:30:05.250', {
                  ScannedLocation: 'Pune_Hub (Maharashtra)',
                  Instructions: 'Consignment Manifested',
                }),
                scan('UD', 'Dispatched', '2026-01-16T09:00:00', { ScannedLocation: null }),
              ],
            },
          },
        ],
      });
    const [found, missing] = await adapter.track(['12345678901', '99999999999'], credentials);
    expect(found).toMatchObject({
      trackingNumber: '12345678901',
      found: true,
      events: [
        {
          rawStatus: 'UD Manifested',
          eventTime: new Date('2026-01-15T05:00:05.250Z'),
          location: 'Pune_Hub (Maharashtra)',
          remark: 'Consignment Manifested',
        },
        { rawStatus: 'UD Dispatched', location: undefined },
      ],
      raw: { ReferenceNo: 'A-1' },
    });
    expect(missing).toEqual({
      trackingNumber: '99999999999',
      found: false,
      events: [],
      raw: null,
    });
  });

  it('reads the answer for unknown numbers', async () => {
    api().query(true).reply(200, { Error: 'No such waybill or Order Id found' });
    const [result] = await adapter.track(['12345678901'], credentials);
    expect(result).toMatchObject({ found: false, events: [] });
  });

  it('reads a webhook into the same event as a poll', () => {
    const [result] = adapter.parseWebhook!({
      Shipment: {
        AWB: '12345678901',
        Status: {
          Status: 'Manifested',
          StatusType: 'UD',
          StatusDateTime: '2026-01-15T10:30:05.250',
          StatusLocation: 'Pune',
          Instructions: 'Consignment Manifested',
        },
      },
    });
    expect(result?.events).toEqual([
      {
        rawStatus: 'UD Manifested',
        eventTime: new Date('2026-01-15T05:00:05.250Z'),
        location: 'Pune',
        remark: 'Consignment Manifested',
      },
    ]);
    expect(() => adapter.parseWebhook!({ other: true })).toThrow(
      expect.objectContaining({ kind: 'MALFORMED' }),
    );
  });

  it('checks the token of a webhook', () => {
    const check = (headers: Record<string, string>, stored: Record<string, string> = credentials) =>
      adapter.verifyWebhook!(headers, Buffer.from(''), stored);
    expect(check({ authorization: 'Bearer hook-1' })).toBe(true);
    expect(check({ authorization: 'Bearer other' })).toBe(false);
    expect(check({})).toBe(false);
    expect(check({ authorization: 'Bearer undefined' }, { apiToken: 'token-1' })).toBe(false);
  });

  it('AC-12.3 turns every failure into a known kind without the token', async () => {
    const failures: [number, nock.Body, string][] = [
      [500, 'error', 'HTTP_5XX'],
      [401, '', 'AUTH'],
      [403, '', 'AUTH'],
      [400, '', 'REJECTED'],
      [302, '', 'MALFORMED'],
      [200, '<html>', 'MALFORMED'],
      [200, { unexpected: true }, 'MALFORMED'],
      [200, { ShipmentData: [{ Shipment: { AWB: '1', Scans: 'none' } }] }, 'MALFORMED'],
    ];
    for (const [status, body, kind] of failures) {
      api().query(true).reply(status, body);
      const error: unknown = await adapter.track(['1'], credentials).catch((e: unknown) => e);
      expect(error).toMatchObject({ kind });
      expect(String(error)).not.toContain('token-1');
    }
    api().query(true).replyWithError('reset');
    await expect(adapter.track(['1'], credentials)).rejects.toMatchObject({ kind: 'NETWORK' });
  });

  it('AC-12.4 passes on when the carrier asks to wait', async () => {
    api().query(true).reply(429, '', { 'Retry-After': '90' });
    await expect(adapter.track(['1'], credentials)).rejects.toMatchObject({
      kind: 'RATE_LIMITED',
      retryAfterSeconds: 90,
    });
  });
});

describe('Shiprocket', () => {
  const adapter = registry.get('shiprocket');
  const credentials = { email: 'api@example.com', password: 'secret-1', webhookToken: 'hook-2' };
  const api = () => nock('https://apiv2.shiprocket.in/v1/external');
  const login = (token: string) =>
    api()
      .post('/auth/login', { email: 'api@example.com', password: 'secret-1' })
      .reply(200, { token });
  const track = (token: string) =>
    api()
      .post('/courier/track/awbs', { awbs: ['AWB1', 'AWB2'] })
      .matchHeader('authorization', `Bearer ${token}`);
  const scans = [
    {
      date: '2026-01-15 10:30:05',
      activity: 'Out for delivery - with Agent 12',
      location: 'Pune',
      'sr-status-label': 'OUT FOR DELIVERY',
    },
    { date: '2026-01-15 09:00:00', activity: 'In Transit - Bag', 'sr-status-label': 'NA' },
    { date: '2026-01-15 08:00:00', activity: '-', 'sr-status-label': 'NA' },
  ];

  it('signs in once and reads the activities', async () => {
    login('first');
    track('first')
      .times(2)
      .reply(200, {
        AWB1: { tracking_data: { track_status: 1, shipment_track_activities: scans } },
        AWB2: { tracking_data: { track_status: 0, shipment_track_activities: null } },
      });
    const [first, second] = await adapter.track(['AWB1', 'AWB2'], credentials);
    expect(first!.events).toEqual([
      {
        rawStatus: 'OUT FOR DELIVERY',
        eventTime: new Date('2026-01-15T05:00:05Z'),
        location: 'Pune',
        remark: 'Out for delivery - with Agent 12',
      },
      {
        rawStatus: 'In Transit - Bag',
        eventTime: new Date('2026-01-15T03:30:00Z'),
        location: undefined,
        remark: 'In Transit - Bag',
      },
    ]);
    expect(second).toMatchObject({ found: false, events: [] });
    await adapter.track(['AWB1', 'AWB2'], credentials);
  });

  it('signs in again when the token is refused', async () => {
    track('first').reply(401);
    login('second');
    track('second').reply(200, {});
    const results = await adapter.track(['AWB1', 'AWB2'], credentials);
    expect(results.map(({ found }) => found)).toEqual([false, false]);
  });

  it('signs in again after nine days', async () => {
    clock.advance(9 * 86_400);
    login('third');
    track('third').reply(200, {});
    await adapter.track(['AWB1', 'AWB2'], credentials);
  });

  it('AC-06.4 reports rejected credentials', async () => {
    clock.advance(9 * 86_400);
    api().post('/auth/login').times(2).reply(403);
    await expect(adapter.track(['AWB1'], credentials)).rejects.toMatchObject({ kind: 'AUTH' });
  });

  it('AC-12.3 reports an entry in another format', async () => {
    login('fourth');
    track('fourth').reply(200, { AWB1: { tracking: 'none' } });
    await expect(adapter.track(['AWB1', 'AWB2'], credentials)).rejects.toMatchObject({
      kind: 'MALFORMED',
    });
  });

  it('reads a webhook and gives the reason to the newest failed attempt', () => {
    const undelivered = (date: string) => ({
      date,
      activity: 'Undelivered',
      'sr-status-label': 'UNDELIVERED',
    });
    const [result] = adapter.parseWebhook!({
      awb: 19041424751540,
      undelivered_reason: 'Customer not reachable',
      scans: [undelivered('2026-01-16 18:00:00'), undelivered('2026-01-15 18:00:00')],
    });
    expect(result).toMatchObject({
      trackingNumber: '19041424751540',
      events: [{ remark: 'Customer not reachable' }, { remark: 'Undelivered' }],
    });
    expect(() => adapter.parseWebhook!([])).toThrow();
  });

  it('checks the token of a webhook in both headers', () => {
    const check = (headers: Record<string, string>, stored: Record<string, string> = credentials) =>
      adapter.verifyWebhook!(headers, Buffer.from(''), stored);
    expect(check({ 'x-api-key': 'hook-2' })).toBe(true);
    expect(check({ authorization: 'hook-2' })).toBe(true);
    expect(check({ 'x-api-key': 'hook-1' })).toBe(false);
    expect(check({ 'x-api-key': '' }, {})).toBe(false);
  });
});

describe('Simulator', () => {
  const adapter = registry.get('simulator');
  const occurredAt = new Date('2026-01-15T10:30:05.250Z');

  it('reports the steps of a journey', async () => {
    journeys.set('SIMN0000000042', [
      { status: 'Delivered', occurredAt, location: 'Pune', note: null },
    ]);
    const [known, unknown] = await adapter.track(['SIMN0000000042', 'SIMN0000000043'], {});
    expect(known).toMatchObject({
      found: true,
      events: [{ rawStatus: 'Delivered', eventTime: occurredAt, location: 'Pune' }],
    });
    expect(unknown).toMatchObject({ found: false, events: [] });
  });

  it('accepts only signed webhooks', () => {
    const secret = `whsec_${Buffer.alloc(32, 1).toString('base64')}`;
    const body = Buffer.from('{}');
    const headers = { ...signWebhook([secret], 'message-1', clock.now(), body) };
    expect(adapter.verifyWebhook!(headers, body, { webhookSecret: secret })).toBe(true);
    expect(adapter.verifyWebhook!(headers, Buffer.from('{ }'), { webhookSecret: secret })).toBe(
      false,
    );
    expect(adapter.verifyWebhook!(headers, body, {})).toBe(false);
  });

  it('reads a webhook', () => {
    const event = { status: 'Delivered', occurredAt: '2026-01-15T16:00:05.250+05:30' };
    const [result] = adapter.parseWebhook!({ trackingNumber: 'SIMN0000000042', events: [event] });
    expect(result?.events).toEqual([
      { rawStatus: 'Delivered', eventTime: occurredAt, location: undefined, remark: undefined },
    ]);
    expect(() => adapter.parseWebhook!({ trackingNumber: 1 })).toThrow();
  });
});

describe('AC-05.2 stubs', () => {
  it.each(['bluedart', 'shadowfax'])('%s is listed but never configured', async (code) => {
    const adapter = registry.get(code);
    expect(adapter.meta.availability).toBe('STUB');
    expect(adapter.capabilities).toMatchObject({ polling: false, webhooks: false });
    await expect(adapter.track(['1'], {})).rejects.toMatchObject({ kind: 'NOT_CONFIGURED' });
  });
});

describe('AC-08.2 carrier detection', () => {
  const service = new CarriersService(undefined as never, registry, clock);
  const rank = (number: string, ...configured: string[]) => {
    const { candidates, selected } = service.rank(number, new Set(configured));
    return { codes: candidates.map(({ carrier }) => carrier.code), selected: selected?.code };
  };

  it('selects a clear leader among the configured carriers', () => {
    expect(rank('SIMN0000000042', 'simulator')).toEqual({
      codes: ['simulator', 'shiprocket'],
      selected: 'simulator',
    });
    expect(rank('12345678901', 'delhivery', 'shiprocket')).toEqual({
      codes: ['delhivery', 'bluedart', 'shiprocket'],
      selected: 'delhivery',
    });
  });

  it('selects nothing when no configured carrier is clear', () => {
    expect(rank('12345678901', 'shiprocket').selected).toBeUndefined();
    expect(rank('12345678901').selected).toBeUndefined();
    expect(rank('AB-1')).toEqual({ codes: [], selected: undefined });
  });
});

describe('Indian carrier times', () => {
  it.each([
    ['2026-01-15 10:30:05', '2026-01-15T05:00:05.000Z'],
    ['2026-01-15T10:30', '2026-01-15T05:00:00.000Z'],
    ['2026-01-15T10:30:05Z', '2026-01-15T10:30:05.000Z'],
    ['2026-01-15T10:30:05+05:30', '2026-01-15T05:00:05.000Z'],
  ])('reads %s', (text, expected) => {
    expect(parseIndiaTime(text).toISOString()).toBe(expected);
  });

  it('gives an invalid date for other text', () => {
    expect(parseIndiaTime('tomorrow').getTime()).toBeNaN();
    expect(parseIndiaTime(null).getTime()).toBeNaN();
  });
});
