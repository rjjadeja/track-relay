# Track Relay

[![CI](https://github.com/rjjadeja/track-relay/actions/workflows/ci.yml/badge.svg)](https://github.com/rjjadeja/track-relay/actions/workflows/ci.yml)

Track Relay follows parcels across carriers and gives you one API, one set of statuses and one signed webhook for all of them.

**Live:** [track-relay-jaqk.onrender.com](https://track-relay-jaqk.onrender.com) · **API docs:** [Swagger UI](https://track-relay-api.onrender.com/api/docs)

**Demo login:** press "Open the demo workspace" on the sign in page, or use `demo@trackrelay.example` with the password `demo-track-relay`.

> The API runs on a free plan and sleeps when nobody uses it. The first visit can take a minute or more, and the page tells you while the server wakes up. Every shipment in the demo is simulated, and the workspace is reset regularly.

![Shipments with their latest status](docs/screenshots/shipments.png)

## The problem

Every carrier reports parcels in its own words, in its own format and on its own schedule. One says "Out for Delivery", the next "OFD", a third sends the same scan twice and yesterday's scan last. A shop that works with several carriers ends up with several integrations, several status lists, and support staff who open carrier websites to find out where a parcel is.

## The solution

Register a tracking number once. Track Relay asks the carrier at sensible intervals, accepts the carrier's webhooks, removes duplicates, puts late events in their place and translates everything into eleven statuses. Your system receives one signed webhook whenever a status changes, and your customer gets a clean tracking page.

You need no carrier account to try it. The simulator is an ordinary carrier in the system, so its parcels take the same path as real ones: polling, signed webhooks, status mapping and alerts. A journey of days takes minutes.

## Features

- **One status model.** Eleven statuses for all carriers. The carrier's own words and data are always kept.
- **Two ways in.** Scheduled polling with backoff and rate limits, and carrier webhooks that are verified.
- **Safe against bad data.** Duplicate and late events never corrupt a status.
- **Signed webhooks out.** HMAC SHA 256 in the [Standard Webhooks](https://www.standardwebhooks.com) format, up to eight attempts, a full log, and one click to send again.
- **Stuck and failed parcels.** Parcels that have been silent for too long, and deliveries that failed, with the reason.
- **Status mapping review.** See how each carrier phrase was understood, and correct it for past and future events.
- **Carrier performance.** Delivery times, first attempt success and returns for each carrier.
- **Public tracking page.** A link for the recipient that shows no personal data.
- **Carrier simulator.** Five journeys: normal, delayed, failed and returned, stuck, and duplicate or late events.
- **Workspaces, roles and API keys.** Carrier credentials are encrypted with AES 256 GCM, API keys are stored as hashes.

### Carriers

| Carrier | State |
|---|---|
| Simulator | Always on |
| Shiprocket, Delhivery | Built from their public documentation and tested with handwritten answers. Needs your credentials. **Not yet tried with a live account** |
| Blue Dart, Shadowfax | Placeholder that answers "not configured", because no usable public documentation was found. See [the notes](docs/carrier-apis/README.md) |

## Screenshots

All taken from the running application with simulated shipments.

| | |
|---|---|
| ![Shipment timeline](docs/screenshots/shipment.png) **Shipment.** Every event with the carrier's own words | ![Stuck shipments](docs/screenshots/stuck.png) **Stuck shipments.** How long each parcel has been silent |
| ![Webhook delivery log](docs/screenshots/deliveries.png) **Delivery log.** Each webhook with its result and attempts | ![Status mapping](docs/screenshots/mappings.png) **Status mapping.** What each phrase counts as, and who decided |
| ![Public tracking page](docs/screenshots/public-tracking.png) **Tracking page.** What the recipient sees | ![API keys](docs/screenshots/api-keys.png) **API keys.** Access for your own systems |

## Architecture

```mermaid
flowchart LR
    DEV[Your system] -->|REST, API key| API
    UI[React dashboard] --> API
    PUB[Public tracking page] --> API
    CARR[Carriers] -->|signed webhooks| HOOK[Inbound webhooks]
    SCHED[Scheduler] --> POLL[Polling worker]
    POLL --> ADAPT[Carrier adapters]
    ADAPT --> REAL[Carrier APIs]
    ADAPT --> SIM[Simulator]
    POLL --> INGEST[Ingestion and status]
    HOOK --> INGEST
    INGEST --> DB[(PostgreSQL: data and queues)]
    API --> DB
    DB --> OUT[Outbound webhook worker]
    OUT -->|signed webhooks| DEV
    INGEST -.->|unknown phrases, later| AI[Language model]
```

The API and the workers run in one process. A status change, its webhook record and its queue job are written in one transaction, so a webhook is never lost between the database and the receiver.

More detail: [high level design](docs/architecture/hld.md), [low level design](docs/architecture/lld.md), [database schema](docs/architecture/schema.md), [API contract](docs/api/openapi.yaml) and the [decision records](docs/adr).

## Technology

| Choice | Reason |
|---|---|
| NestJS, TypeScript in strict mode | Clear modules for an API with several background workers |
| PostgreSQL | Unique constraints and transactions are what make ingestion safe to repeat. Raw carrier data fits in `jsonb` |
| pg-boss | Queues inside PostgreSQL: a job is saved in the same transaction as the data, and no extra server is needed |
| Prisma | Typed queries and versioned migrations |
| Zod | Checks every carrier answer and request at the border |
| React, TanStack Query | A typed client generated from the API contract |
| Jest, Playwright | Tests against a real PostgreSQL and through a real browser |
| Render and Neon | Free hosting for a small service and its database |

## The AI feature

Carriers invent new phrases all the time. A phrase that no rule recognises is stored as `UNKNOWN`, and a language model is asked later, in the background, which of the eleven statuses fits. A confident answer is applied and marked as set by the model, so that a person can check or correct it. The model also sorts unclear remarks about failed deliveries and writes the short explanation for a stuck parcel.

- **Configuration.** `LLM_PROVIDER` is `gemini`, `groq` or `ollama`, with `LLM_API_KEY` and an optional `LLM_MODEL`.
- **Limits.** 8 seconds, at most one retry, a schema check of every answer, and a cap for each minute and day. One answer covers every later event with the same phrase.
- **Fallback.** Tracking never waits for the model. Without a key, rules and people decide, and stuck parcels get a template text.

## Run it locally

You need Docker. No settings are required.

```bash
git clone https://github.com/rjjadeja/track-relay.git
cd track-relay
docker compose up --build
```

Then open <http://localhost:5182>. The API is on port 8082 and PostgreSQL on 5442.

[`backend/.env.example`](backend/.env.example) explains every variable. These matter most:

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | PostgreSQL address, direct and not through a transaction pooler |
| `JWT_SECRET` | At least 32 characters |
| `APP_ENCRYPTION_KEY` | 32 bytes in base64, encrypts carrier credentials |
| `PUBLIC_API_URL`, `PUBLIC_WEB_URL` | Addresses of the API and the dashboard |
| `LLM_PROVIDER`, `LLM_API_KEY` | Optional, for unknown phrases |

### Use the API

Create a key under "API keys", then:

```bash
curl -X POST http://localhost:8082/api/v1/shipments \
  -H "Authorization: Bearer $TRACK_RELAY_KEY" \
  -H "Content-Type: application/json" \
  -d '{"trackingNumber": "SIMN0000000042", "reference": "ORDER-1001"}'
```

## Tests

| Suite | Tests |
|---|---|
| Backend unit | 225 |
| Backend integration, on a real PostgreSQL | 135 |
| Dashboard | 84 |
| Browser, whole application | 4 |

All pass in GitHub Actions. Backend coverage is 99.1% of lines and 84.3% of branches.

```bash
cd backend && npm ci && npm run db:generate && npm run test:coverage   # needs PostgreSQL
cd frontend && npm ci && npm test
cd e2e && npm ci && npx playwright install chromium && npm test       # needs docker compose up
```

The [test report](docs/testing/report.md) lists what is covered and what is not.

## Deployment

A push to `main` runs all checks. When they pass, the same commit is deployed to Render and the live site is checked. The [deployment guide](docs/deployment.md) has every step for your own installation.

The live API is watched by [API Guardian](https://github.com/rjjadeja/api-guardian), which has its own demo. It receives the outline of each request, such as route, status and duration, and never content, tokens or identities. This is off unless [three variables](docs/deployment.md#monitoring-with-api-guardian) are set.

While the free server sleeps, nothing is polled or sent. Overdue work is picked up when it wakes, because every schedule is a due time in the database.

## Add a carrier

A carrier is one adapter file and one line in the registry:

```ts
export class NorthpostAdapter implements CarrierAdapter {
  readonly code = 'northpost';
  readonly capabilities = { polling: true, webhooks: true, batchSize: 1 };
  readonly meta = { /* name, credential fields, rate limit, exact status texts */ };

  detect(trackingNumber: string) { /* how sure is it that this number is ours */ }
  track(numbers: string[], credentials: CarrierCredentials) { /* ask the carrier */ }
  verifyWebhook(headers, rawBody, credentials) { /* optional */ }
  parseWebhook(body: unknown) { /* optional */ }
}
```

Detection, encrypted credentials, polling, rate limits, the circuit breaker and the dashboard read everything from the adapter. A test proves it by adding a carrier this way. The [step by step guide](docs/add-a-carrier.md) has a complete example.

## Roadmap

- Try the Shiprocket and Delhivery adapters with live accounts
- Blue Dart and Shadowfax, once their documentation is available
- Email alerts for stuck parcels
- Separate processes for the API and the workers

## Licence

[MIT](LICENSE)
