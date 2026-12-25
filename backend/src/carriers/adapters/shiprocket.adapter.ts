import { z } from 'zod';
import { constantTimeEqual, sha256Hex } from '../../common/hash.js';
import type { CanonicalStatus } from '../../common/status.js';
import {
  AdapterContext,
  CarrierAdapter,
  CarrierCredentials,
  CarrierError,
  CarrierMeta,
  RawEvent,
  RawTrackingResult,
} from '../adapter.js';
import { parseIndiaTime } from '../india-time.js';

const API = 'https://apiv2.shiprocket.in/v1/external';
const TOKEN_LIFE_MS = 9 * 86_400_000;

const LABELS: Partial<Record<CanonicalStatus, string[]>> = {
  INFO_RECEIVED: [
    'AWB ASSIGNED',
    'LABEL GENERATED',
    'PICKUP GENERATED',
    'PICKUP QUEUED',
    'MANIFEST GENERATED',
    'PICKUP RESCHEDULED',
    'OUT FOR PICKUP',
    'PICKUP BOOKED',
    'SHIPMENT BOOKED',
    'BOX PACKING',
    'FC ALLOCATED',
    'PICKLIST GENERATED',
    'READY TO PACK',
    'PACKED',
    'FC MANIFEST GENERATED',
  ],
  PICKED_UP: ['PICKED UP'],
  IN_TRANSIT: [
    'SHIPPED',
    'IN TRANSIT',
    'REACHED AT DESTINATION HUB',
    'REACHED WAREHOUSE',
    'CUSTOM CLEARED',
    'IN FLIGHT',
    'HANDOVER TO COURIER',
    'IN TRANSIT OVERSEAS',
    'REACHED OVERSEAS WAREHOUSE',
    'CUSTOM CLEARED OVERSEAS',
    'EN ROUTE TO THE DESTINATION',
  ],
  OUT_FOR_DELIVERY: ['OUT FOR DELIVERY'],
  DELIVERED: ['DELIVERED', 'FULFILLED'],
  FAILED_ATTEMPT: ['UNDELIVERED'],
  EXCEPTION: [
    'LOST',
    'PICKUP ERROR',
    'PICKUP EXCEPTION',
    'DELAYED',
    'DESTROYED',
    'DAMAGED',
    'MISROUTED',
    'DISPOSED OFF',
    'HANDOVER EXCEPTION',
    'PACKED EXCEPTION',
    'ON HOLD',
    'UNTRACEABLE',
    'ISSUE RELATED TO THE RECIPIENT',
    'PARTIAL DELIVERED',
  ],
  RTO_INITIATED: [
    'RTO INITIATED',
    'RTO REQUESTED',
    'RTO NDR',
    'RTO OFD',
    'RTO IN TRANSIT',
    'REACHED BACK AT SELLER CITY',
  ],
  RTO_DELIVERED: ['RTO DELIVERED', 'RTO ACKNOWLEDGED'],
  CANCELLED: ['CANCELLED', 'CANCELLED BEFORE DISPATCH'],
};

const scanSchema = z.object({
  date: z.string(),
  activity: z.string().nullish(),
  location: z.string().nullish(),
  'sr-status-label': z.string().nullish(),
});
type Scan = z.output<typeof scanSchema>;

const trackingDataSchema = z.object({
  track_status: z.number().nullish(),
  shipment_track_activities: z.array(scanSchema).nullish(),
});
const trackingSchema = z.record(z.string(), z.unknown());
const loginSchema = z.object({ token: z.string().min(1) });
const webhookSchema = z.object({
  awb: z.union([z.string(), z.number()]).transform(String),
  scans: z.array(scanSchema).nullish(),
  undelivered_reason: z.string().nullish(),
});

export class ShiprocketAdapter implements CarrierAdapter {
  readonly code = 'shiprocket';
  readonly capabilities = { polling: true, webhooks: true, batchSize: 50 };
  readonly meta: CarrierMeta = {
    name: 'Shiprocket',
    // The carrier refuses webhook URLs that contain its own name.
    hookSlug: 'aggregator-1',
    availability: 'AVAILABLE',
    documentationUrl: 'https://apidocs.shiprocket.in',
    credentialFields: [
      {
        name: 'email',
        label: 'API user email',
        secret: false,
        required: true,
        help: 'Create an API user in the Shiprocket panel under Settings, API.',
      },
      { name: 'password', label: 'API user password', secret: true, required: true },
      {
        name: 'webhookToken',
        label: 'Webhook token',
        secret: true,
        required: false,
        help: 'The security token that you enter in the Shiprocket webhook settings.',
      },
    ],
    webhookSecretField: 'webhookToken',
    rateLimit: { scope: 'ACCOUNT', capacity: 60, refillPerSecond: 5 },
    eventTimePrecision: 'second',
    statusRules: Object.fromEntries(
      Object.entries(LABELS).flatMap(([status, labels]) =>
        labels.map((label) => [label, status as CanonicalStatus]),
      ),
    ),
  };

  private readonly tokens = new Map<string, { token: string; expiresAt: number }>();

  constructor(private readonly context: AdapterContext) {}

  detect(trackingNumber: string): number {
    return /^[A-Z0-9]{8,20}$/.test(trackingNumber) ? 0.2 : 0;
  }

  async track(numbers: string[], credentials: CarrierCredentials): Promise<RawTrackingResult[]> {
    const answer = await this.fetchTracking(numbers, credentials);
    return numbers.map((trackingNumber) => {
      const raw = answer[trackingNumber];
      if (raw === undefined) return { trackingNumber, found: false, events: [], raw: null };
      const entry = z.object({ tracking_data: trackingDataSchema }).safeParse(raw);
      if (!entry.success) throw new CarrierError('MALFORMED', 'The response has another format.');
      const { track_status: status, shipment_track_activities: scans } = entry.data.tracking_data;
      return {
        trackingNumber,
        found: status !== 0,
        events: toEvents(scans ?? []),
        raw,
      };
    });
  }

  verifyWebhook(headers: Record<string, string>, _body: Buffer, credentials: CarrierCredentials) {
    const expected = credentials['webhookToken'];
    if (!expected) return false;
    return ['x-api-key', 'authorization'].some((name) => {
      const given = headers[name];
      return given !== undefined && constantTimeEqual(given, expected);
    });
  }

  parseWebhook(body: unknown): RawTrackingResult[] {
    const result = webhookSchema.safeParse(body);
    if (!result.success) throw new CarrierError('MALFORMED', 'The webhook has another format.');
    const { awb, scans, undelivered_reason: reason } = result.data;
    const events = toEvents(scans ?? []);
    if (reason) {
      const failed = events.filter((event) => event.rawStatus.toUpperCase() === 'UNDELIVERED');
      const latest = failed.sort((a, b) => b.eventTime.getTime() - a.eventTime.getTime())[0];
      if (latest) latest.remark = reason;
    }
    return [{ trackingNumber: awb, found: true, events, raw: body }];
  }

  private async fetchTracking(numbers: string[], credentials: CarrierCredentials) {
    const cacheKey = sha256Hex(`${credentials['email']}\n${credentials['password']}`);
    const call = async () =>
      this.context.http.request(
        {
          method: 'POST',
          url: `${API}/courier/track/awbs`,
          headers: { authorization: `Bearer ${await this.token(cacheKey, credentials)}` },
          json: { awbs: numbers },
        },
        trackingSchema,
      );
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof CarrierError) || error.kind !== 'AUTH') throw error;
      this.tokens.delete(cacheKey);
      return call();
    }
  }

  private async token(cacheKey: string, credentials: CarrierCredentials): Promise<string> {
    const now = this.context.clock.now().getTime();
    const cached = this.tokens.get(cacheKey);
    if (cached && cached.expiresAt > now) return cached.token;
    const { token } = await this.context.http.request(
      {
        method: 'POST',
        url: `${API}/auth/login`,
        json: { email: credentials['email'], password: credentials['password'] },
      },
      loginSchema,
    );
    this.tokens.set(cacheKey, { token, expiresAt: now + TOKEN_LIFE_MS });
    return token;
  }
}

function toEvents(scans: Scan[]): RawEvent[] {
  return scans.flatMap((scan) => {
    const label = scan['sr-status-label']?.trim();
    const activity = scan.activity?.trim() ?? '';
    const hasLabel = label !== undefined && label !== '' && label.toUpperCase() !== 'NA';
    if (!hasLabel && !/\p{L}/u.test(activity)) return [];
    return [
      {
        rawStatus: hasLabel ? label : activity,
        eventTime: parseIndiaTime(scan.date),
        location: scan.location ?? undefined,
        remark: activity === '' ? undefined : activity,
      },
    ];
  });
}
