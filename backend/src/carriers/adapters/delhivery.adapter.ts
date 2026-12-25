import { z } from 'zod';
import { constantTimeEqual } from '../../common/hash.js';
import {
  AdapterContext,
  CarrierAdapter,
  CarrierCredentials,
  CarrierError,
  CarrierMeta,
  RawTrackingResult,
} from '../adapter.js';
import { parseIndiaTime } from '../india-time.js';

const TRACKING_URL = 'https://track.delhivery.com/api/v1/packages/json/';

const awb = z.union([z.string(), z.number()]).transform(String);

const shipmentSchema = z.object({
  AWB: awb,
  Scans: z
    .array(
      z.object({
        ScanDetail: z.object({
          ScanType: z.string(),
          Scan: z.string(),
          ScanDateTime: z.string(),
          ScannedLocation: z.string().nullish(),
          Instructions: z.string().nullish(),
        }),
      }),
    )
    .nullish(),
});

const trackingSchema = z
  .object({
    ShipmentData: z.array(z.object({ Shipment: shipmentSchema.loose() })).optional(),
    Error: z.unknown().optional(),
  })
  .refine((answer) => answer.ShipmentData !== undefined || answer.Error !== undefined);

const webhookSchema = z.object({
  Shipment: z.object({
    AWB: awb,
    Status: z.object({
      Status: z.string(),
      StatusType: z.string(),
      StatusDateTime: z.string(),
      StatusLocation: z.string().nullish(),
      Instructions: z.string().nullish(),
    }),
  }),
});

export class DelhiveryAdapter implements CarrierAdapter {
  readonly code = 'delhivery';
  readonly capabilities = { polling: true, webhooks: true, batchSize: 30 };
  readonly meta: CarrierMeta = {
    name: 'Delhivery',
    hookSlug: 'delhivery',
    availability: 'AVAILABLE',
    documentationUrl: 'https://delhivery-express-api-doc.readme.io',
    credentialFields: [
      { name: 'apiToken', label: 'API token', secret: true, required: true },
      {
        name: 'webhookToken',
        label: 'Webhook token',
        secret: true,
        required: false,
        help: 'Ask Delhivery to send the header "Authorization: Bearer" with this value.',
      },
    ],
    webhookSecretField: 'webhookToken',
    rateLimit: { scope: 'CARRIER', capacity: 100, refillPerSecond: 2 },
    eventTimePrecision: 'second',
    statusRules: {
      'UD MANIFESTED': 'INFO_RECEIVED',
      'UD IN TRANSIT': 'IN_TRANSIT',
      'UD PENDING': 'IN_TRANSIT',
      'UD DISPATCHED': 'OUT_FOR_DELIVERY',
      'DL DELIVERED': 'DELIVERED',
      'RT IN TRANSIT': 'RTO_INITIATED',
      'RT PENDING': 'RTO_INITIATED',
      'RT DISPATCHED': 'RTO_INITIATED',
      'DL RTO': 'RTO_DELIVERED',
      'DL DTO': 'RTO_DELIVERED',
      'PP SCHEDULED': 'INFO_RECEIVED',
      'PU IN TRANSIT': 'IN_TRANSIT',
      'CN CANCELED': 'CANCELLED',
      'CN CANCELLED': 'CANCELLED',
    },
  };

  constructor(private readonly context: AdapterContext) {}

  detect(trackingNumber: string): number {
    return /^\d{11,14}$/.test(trackingNumber) ? 0.6 : 0;
  }

  async track(numbers: string[], credentials: CarrierCredentials): Promise<RawTrackingResult[]> {
    const url = new URL(TRACKING_URL);
    url.searchParams.set('waybill', numbers.join(','));
    url.searchParams.set('token', credentials['apiToken'] ?? '');
    const answer = await this.context.http.request(
      { method: 'GET', url: url.href },
      trackingSchema,
    );
    const shipments = new Map(
      (answer.ShipmentData ?? []).map((entry) => [entry.Shipment.AWB, entry.Shipment]),
    );
    return numbers.map((trackingNumber) => {
      const shipment = shipments.get(trackingNumber);
      return {
        trackingNumber,
        found: shipment !== undefined,
        events: (shipment?.Scans ?? []).map(({ ScanDetail: scan }) => ({
          rawStatus: `${scan.ScanType} ${scan.Scan}`,
          eventTime: parseIndiaTime(scan.ScanDateTime),
          location: scan.ScannedLocation ?? undefined,
          remark: scan.Instructions ?? undefined,
        })),
        raw: shipment ?? null,
      };
    });
  }

  verifyWebhook(headers: Record<string, string>, _body: Buffer, credentials: CarrierCredentials) {
    const token = credentials['webhookToken'];
    const given = headers['authorization'];
    return !!token && given !== undefined && constantTimeEqual(given, `Bearer ${token}`);
  }

  parseWebhook(body: unknown): RawTrackingResult[] {
    const result = webhookSchema.safeParse(body);
    if (!result.success) throw new CarrierError('MALFORMED', 'The webhook has another format.');
    const { AWB: trackingNumber, Status: status } = result.data.Shipment;
    return [
      {
        trackingNumber,
        found: true,
        events: [
          {
            rawStatus: `${status.StatusType} ${status.Status}`,
            eventTime: parseIndiaTime(status.StatusDateTime),
            location: status.StatusLocation ?? undefined,
            remark: status.Instructions ?? undefined,
          },
        ],
        raw: body,
      },
    ];
  }
}
