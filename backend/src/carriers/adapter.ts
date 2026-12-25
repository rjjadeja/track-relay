import type { Clock } from '../common/clock.js';
import type { CanonicalStatus } from '../common/status.js';
import type { CarrierHttp } from './carrier-http.js';

export type CarrierCredentials = Record<string, string>;

export interface CarrierAdapter {
  readonly code: string;
  readonly capabilities: { polling: boolean; webhooks: boolean; batchSize: number };
  readonly meta: CarrierMeta;
  /** Confidence from 0 to 1 that the number belongs to this carrier. */
  detect(trackingNumber: string): number;
  /** Returns one result per requested number. Throws only `CarrierError`. */
  track(numbers: string[], credentials: CarrierCredentials): Promise<RawTrackingResult[]>;
  verifyWebhook?(
    headers: Record<string, string>,
    rawBody: Buffer,
    credentials: CarrierCredentials,
  ): boolean;
  parseWebhook?(body: unknown): RawTrackingResult[];
}

export interface CarrierMeta {
  name: string;
  /** Path segment of the inbound webhook URL. */
  hookSlug: string;
  availability: 'AVAILABLE' | 'STUB';
  documentationUrl: string | null;
  credentialFields: CredentialField[];
  /** Credential that verifies webhooks. */
  webhookSecretField: string | null;
  rateLimit: RateLimit;
  eventTimePrecision: 'second' | 'minute';
  /** Exact rules from raw status text to canonical status. */
  statusRules: Record<string, CanonicalStatus>;
}

export interface CredentialField {
  name: string;
  label: string;
  secret: boolean;
  required: boolean;
  help?: string;
}

export interface RateLimit {
  scope: 'CARRIER' | 'ACCOUNT';
  capacity: number;
  refillPerSecond: number;
}

export interface RawTrackingResult {
  trackingNumber: string;
  found: boolean;
  events: RawEvent[];
  /** The part of the payload that belongs to this number. */
  raw: unknown;
}

export interface RawEvent {
  /** Must come from the same carrier field in `track` and `parseWebhook`. */
  rawStatus: string;
  /** An unreadable time is an invalid date, which ingestion skips. */
  eventTime: Date;
  location?: string;
  remark?: string;
}

export type CarrierErrorKind =
  | 'TIMEOUT'
  | 'NETWORK'
  | 'HTTP_5XX'
  | 'MALFORMED'
  | 'RATE_LIMITED'
  | 'AUTH'
  | 'REJECTED'
  | 'NOT_CONFIGURED';

export class CarrierError extends Error {
  constructor(
    readonly kind: CarrierErrorKind,
    message: string = kind,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

/** What an adapter may use besides its own code. */
export interface AdapterContext {
  http: CarrierHttp;
  clock: Clock;
  journeys: JourneySource;
}

/** Simulated journeys, which take the place of a carrier system. */
export interface JourneySource {
  /** The steps reported so far per known number. Unknown numbers are missing. */
  report(numbers: string[]): Promise<Map<string, JourneyStep[]>>;
}

export interface JourneyStep {
  status: string;
  occurredAt: Date;
  location: string | null;
  note: string | null;
}

export type AdapterFactory = (context: AdapterContext) => CarrierAdapter;
