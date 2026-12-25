# Add a carrier

A carrier is one adapter file and one line in the registry. Number detection, encrypted credentials, polling with backoff, rate limits, the circuit breaker, inbound webhooks and the dashboard all read what they need from the adapter.

Write it from the carrier's public documentation, and note the source in [carrier-apis](carrier-apis/README.md).

## 1. Write the adapter

`backend/src/carriers/adapters/northpost.adapter.ts`, for a made up carrier:

```ts
import { z } from 'zod';
import { constantTimeEqual } from '../../common/hash.js';
import type {
  AdapterContext,
  CarrierAdapter,
  CarrierCredentials,
  CarrierMeta,
  RawTrackingResult,
} from '../adapter.js';

const parcel = z.object({
  number: z.string(),
  scans: z.array(z.object({ text: z.string(), at: z.string(), place: z.string().nullish() })),
});

export class NorthpostAdapter implements CarrierAdapter {
  readonly code = 'northpost';
  readonly capabilities = { polling: true, webhooks: true, batchSize: 1 };
  readonly meta: CarrierMeta = {
    name: 'Northpost',
    hookSlug: 'northpost',
    availability: 'AVAILABLE',
    documentationUrl: 'https://developer.northpost.example',
    credentialFields: [
      { name: 'apiKey', label: 'API key', secret: true, required: true },
      { name: 'webhookToken', label: 'Webhook token', secret: true, required: false },
    ],
    webhookSecretField: 'webhookToken',
    rateLimit: { scope: 'ACCOUNT', capacity: 10, refillPerSecond: 1 },
    eventTimePrecision: 'second',
    statusRules: {
      'Label created': 'INFO_RECEIVED',
      Collected: 'PICKED_UP',
      'On the van': 'OUT_FOR_DELIVERY',
      Delivered: 'DELIVERED',
    },
  };

  constructor(private readonly context: AdapterContext) {}

  detect(trackingNumber: string): number {
    return /^NP\d{10}$/.test(trackingNumber) ? 0.95 : 0;
  }

  async track(numbers: string[], { apiKey }: CarrierCredentials): Promise<RawTrackingResult[]> {
    return Promise.all(
      numbers.map(async (number) => {
        const url = `https://api.northpost.example/parcels/${encodeURIComponent(number)}`;
        const headers = { authorization: `Bearer ${apiKey}` };
        const request = { method: 'GET' as const, url, headers };
        return this.toResult(await this.context.http.request(request, parcel));
      }),
    );
  }

  verifyWebhook(
    headers: Record<string, string>,
    _rawBody: Buffer,
    { webhookToken }: CarrierCredentials,
  ): boolean {
    const sent = headers['x-northpost-token'];
    return Boolean(webhookToken && sent) && constantTimeEqual(sent!, webhookToken!);
  }

  parseWebhook(body: unknown): RawTrackingResult[] {
    return [this.toResult(parcel.parse(body))];
  }

  private toResult(raw: z.infer<typeof parcel>): RawTrackingResult {
    const events = raw.scans.map((scan) => ({
      rawStatus: scan.text,
      eventTime: new Date(scan.at),
      ...(scan.place && { location: scan.place }),
    }));
    return { trackingNumber: raw.number, found: true, events, raw };
  }
}
```

## 2. Register it

In `backend/src/carriers/registry.ts`:

```ts
export const ADAPTERS: AdapterFactory[] = [
  // ...
  (context) => new NorthpostAdapter(context),
];
```

## Rules an adapter follows

- **Take the status text from the same field in `track` and `parseWebhook`.** An event is recognised by carrier, number, status, time and place. Different texts for one scan would create it twice.
- **Send requests through `context.http`.** It sets the timeout, limits the size of an answer, checks the format and turns every problem into a `CarrierError`. The kind of error decides whether polling waits, slows down or stops.
- **Do not guess a status.** `statusRules` holds the exact texts from the documentation. Other texts go through keyword rules, then to the review page under "Status mapping", where the language model may suggest an answer.
- **Convert times to an exact moment.** Use `parseIndiaTime` for carriers that send Indian time without a zone. An unreadable time is an invalid date, and ingestion skips that event.
- **Without documentation, write a stub.** `stub.adapter.ts` gives a carrier that says "not configured" instead of one that seems to work.

## 3. Test it

Add handwritten answers that follow the documentation to `adapters.spec.ts`. The test `AC-28.1` in `backend/test/carriers.test.ts` proves the promise of this page: it adds a carrier with one adapter and then detects a number, polls, and receives a webhook without any other change.
