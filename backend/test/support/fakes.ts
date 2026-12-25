import type { LookupAddress } from 'node:dns';
import type { AdapterContext, CarrierAdapter, CarrierMeta } from '../../src/carriers/adapter.js';
import type { RawTrackingResult } from '../../src/carriers/adapter.js';
import { Clock } from '../../src/common/clock.js';
import type { Completion, CompletionInput, LlmProvider } from '../../src/ai/provider.js';
import { DnsResolver } from '../../src/webhooks-out/url-policy.js';

/** Stands still until a test moves it. */
export class FakeClock extends Clock {
  private time: number;

  constructor(start: Date = new Date()) {
    super();
    this.time = start.getTime();
  }

  now(): Date {
    return new Date(this.time);
  }

  advance(seconds: number): void {
    this.time += Math.round(seconds * 1000);
  }

  set(time: Date): void {
    this.time = time.getTime();
  }
}

/** Answers with the addresses that a test sets. Other names do not exist. */
export class FakeDns extends DnsResolver {
  readonly records = new Map<string, string[]>();

  override resolve(host: string): Promise<LookupAddress[]> {
    const addresses = this.records.get(host);
    if (!addresses) return Promise.reject(Object.assign(new Error('none'), { code: 'ENOTFOUND' }));
    return Promise.resolve(
      addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    );
  }
}

/** A language model whose next answers are set by the test. */
export class FakeProvider implements LlmProvider {
  readonly name = 'gemini';
  readonly calls: CompletionInput[] = [];
  answer: (input: CompletionInput) => object | string | Error = () => new Error('No answer set');

  complete(input: CompletionInput): Promise<Completion> {
    this.calls.push(input);
    const answer = this.answer(input);
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve({
      text: typeof answer === 'string' ? answer : JSON.stringify(answer),
      promptTokens: 10,
      completionTokens: 5,
    });
  }
}

/** A carrier whose answers are set by the test. */
export class FakeCarrier implements CarrierAdapter {
  readonly capabilities = { polling: true, webhooks: true, batchSize: 10 };
  readonly meta: CarrierMeta;
  readonly calls: { numbers: string[]; credentials: Record<string, string> }[] = [];
  answer: (numbers: string[]) => Promise<RawTrackingResult[]> = (numbers) =>
    Promise.resolve(
      numbers.map((trackingNumber) => ({ trackingNumber, found: false, events: [], raw: null })),
    );

  constructor(
    readonly code: string,
    readonly context?: AdapterContext,
  ) {
    this.meta = {
      name: `Carrier ${code}`,
      hookSlug: code,
      availability: 'AVAILABLE',
      documentationUrl: null,
      credentialFields: [{ name: 'token', label: 'Token', secret: true, required: true }],
      webhookSecretField: 'token',
      rateLimit: { scope: 'ACCOUNT', capacity: 100, refillPerSecond: 10 },
      eventTimePrecision: 'second',
      statusRules: { MOVING: 'IN_TRANSIT', HANDED: 'DELIVERED' },
    };
  }

  detect(trackingNumber: string): number {
    return trackingNumber.startsWith(this.code.toUpperCase()) ? 0.9 : 0;
  }

  track(numbers: string[], credentials: Record<string, string>): Promise<RawTrackingResult[]> {
    this.calls.push({ numbers, credentials });
    return this.answer(numbers);
  }

  verifyWebhook(
    headers: Record<string, string>,
    _body: Buffer,
    credentials: Record<string, string>,
  ) {
    return headers['x-token'] === credentials['token'];
  }

  parseWebhook(body: unknown): RawTrackingResult[] {
    const { number, status, time } = body as { number: string; status: string; time: string };
    return [
      {
        trackingNumber: number,
        found: true,
        events: [{ rawStatus: status, eventTime: new Date(time) }],
        raw: body,
      },
    ];
  }
}
