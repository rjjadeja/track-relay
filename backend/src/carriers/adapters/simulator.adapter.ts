import { z } from 'zod';
import { verifyWebhookSignature } from '../../common/webhook-signature.js';
import {
  AdapterContext,
  CarrierAdapter,
  CarrierCredentials,
  CarrierError,
  CarrierMeta,
  RawTrackingResult,
} from '../adapter.js';

export const SIMULATOR_CODE = 'simulator';
export const SIMULATOR_SECRET_FIELD = 'webhookSecret';

const webhookSchema = z.object({
  trackingNumber: z.string(),
  events: z.array(
    z.object({
      status: z.string(),
      occurredAt: z.string(),
      location: z.string().nullish(),
      note: z.string().nullish(),
    }),
  ),
});

/** A carrier with scripted journeys. It is always available and needs no credentials. */
export class SimulatorAdapter implements CarrierAdapter {
  readonly code = SIMULATOR_CODE;
  readonly capabilities = { polling: true, webhooks: true, batchSize: 50 };
  readonly meta: CarrierMeta = {
    name: 'Simulator',
    hookSlug: 'simulator',
    availability: 'AVAILABLE',
    documentationUrl: null,
    credentialFields: [],
    webhookSecretField: SIMULATOR_SECRET_FIELD,
    rateLimit: { scope: 'ACCOUNT', capacity: 600, refillPerSecond: 10 },
    eventTimePrecision: 'second',
    statusRules: {},
  };

  constructor(private readonly context: AdapterContext) {}

  detect(trackingNumber: string): number {
    return /^SIM[A-Z]\d{10}$/.test(trackingNumber) ? 1 : 0;
  }

  async track(numbers: string[]): Promise<RawTrackingResult[]> {
    const reports = await this.context.journeys.report(numbers);
    return numbers.map((trackingNumber) => {
      const steps = reports.get(trackingNumber);
      return {
        trackingNumber,
        found: steps !== undefined,
        events: (steps ?? []).map((step) => ({
          rawStatus: step.status,
          eventTime: step.occurredAt,
          location: step.location ?? undefined,
          remark: step.note ?? undefined,
        })),
        raw: { trackingNumber, events: steps ?? [] },
      };
    });
  }

  verifyWebhook(headers: Record<string, string>, body: Buffer, credentials: CarrierCredentials) {
    const secret = credentials[SIMULATOR_SECRET_FIELD];
    if (!secret) return false;
    return verifyWebhookSignature(headers, body, [secret], this.context.clock.now());
  }

  parseWebhook(body: unknown): RawTrackingResult[] {
    const result = webhookSchema.safeParse(body);
    if (!result.success) throw new CarrierError('MALFORMED', 'The webhook has another format.');
    const { trackingNumber, events } = result.data;
    return [
      {
        trackingNumber,
        found: true,
        events: events.map((event) => ({
          rawStatus: event.status,
          eventTime: new Date(event.occurredAt),
          location: event.location ?? undefined,
          remark: event.note ?? undefined,
        })),
        raw: body,
      },
    ];
  }
}
