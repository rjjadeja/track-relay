# High level design

Track Relay gives a business one API, one status model and one webhook format for shipments that travel with several carriers.

Related documents: [low level design](lld.md), [database schema](schema.md), [API contract](../api/openapi.yaml), [decision records](../adr/).

## 1. Goals that shape the design

| Goal | Consequence |
|---|---|
| Duplicate and late carrier data never corrupts a status | Events are unique per shipment by content hash, and the status is always recomputed from all events |
| A status change is never lost between the database and the receiver | The event, the webhook record and the queue job are written in one transaction |
| Useful without carrier credentials | The simulator is an ordinary carrier adapter that is always enabled |
| Tracking works without a language model | The model is called in the background and only improves results that already exist |
| Runs on free hosting that sleeps | Every schedule is a due time in the database, so overdue work is found as soon as the process wakes |
| One new file adds a carrier | Everything that is specific to a carrier sits behind the adapter interface |

## 2. Components

```mermaid
flowchart LR
    DEV[Tenant system] -->|"REST, API key"| API
    UI[React dashboard] -->|"REST, access token"| API
    PUB[Public tracking page] --> API
    CARR[Carrier systems] -->|signed webhooks| HOOK

    subgraph SERVICE["Track Relay service, one Node.js process"]
        API[REST API]
        HOOK[Inbound webhook endpoint]
        SCHED[Scheduler loop]
        POLL[Polling worker]
        ADAPT[Carrier adapters]
        INGEST[Ingestion and status derivation]
        MAP[Status mapping]
        OUT[Outbound webhook worker]
        INS[Insights]
        AI[Language model gateway]
        SIM[Simulator]
        SINK[Test receiver]
    end

    subgraph PG["PostgreSQL"]
        DATA[(Application tables)]
        QUEUE[(pg-boss queues)]
    end

    API --> DATA
    HOOK -->|"payload and job, one transaction"| DATA
    HOOK --> QUEUE
    SCHED -->|claims due work| DATA
    SCHED --> QUEUE
    QUEUE --> POLL
    QUEUE --> INGEST
    QUEUE --> OUT
    POLL --> ADAPT
    ADAPT --> SIM
    ADAPT --> REAL[Carrier APIs]
    POLL --> INGEST
    INGEST --> MAP
    INGEST -->|"events, status, webhook record and job, one transaction"| DATA
    INGEST --> QUEUE
    SCHED --> INS
    SCHED --> AI
    AI --> LLM[Language model provider]
    AI --> DATA
    INS --> DATA
    SIM -->|signed simulated webhooks| HOOK
    OUT -->|signed POST| RECV[Tenant endpoint]
    OUT --> SINK
```

| Component | Responsibility |
|---|---|
| REST API | Authentication, validation, tenant isolation, rate limits, reads and commands |
| Inbound webhook endpoint | Verifies the sender, stores the payload, queues it and answers at once |
| Scheduler loop | Finds due work every five seconds: polls, simulated pushes, retries, model work, stuck detection, demo upkeep |
| Polling worker | Calls one adapter for one batch, respects rate limits and the circuit breaker |
| Carrier adapters | Translate one carrier's API and webhooks into raw results |
| Ingestion | Removes duplicates, stores events, derives the status, writes the outbox |
| Status mapping | Turns raw text into a canonical status |
| Outbound webhook worker | Signs, sends, retries and logs |
| Insights | Stuck shipments, failed deliveries, carrier performance |
| Language model gateway | One interface for several providers, with cache, budget, validation and fallback |
| Simulator | Carrier with scripted journeys in accelerated time |
| Test receiver | A webhook target for visitors who do not run their own |

## 3. Data flow

### 3.1 From a carrier to a tenant

```mermaid
flowchart TD
    A1[Poll result] --> N
    A2[Verified webhook] --> P[Store payload and queue job] --> N
    N[Normalise text, time and location] --> R[Resolve status mapping]
    R --> L[Lock the shipment row]
    L --> D{Event already known?}
    D -->|yes| E1[Ignore, or fill in a missing location]
    D -->|no| E2[Insert event]
    E1 --> C[Recompute status from all events]
    E2 --> C
    C --> Q{Status changed?}
    Q -->|no| Z[Commit]
    Q -->|yes| W[Write webhook event, deliveries and queue jobs]
    W --> Z
    Z --> S[Outbound worker signs and sends]
    S --> T{2xx?}
    T -->|yes| OK[Succeeded]
    T -->|no| RT[Retry with backoff, at most 8 attempts]
    RT --> S
```

Everything from the lock to the commit is one database transaction.

### 3.2 Unknown status text

```mermaid
flowchart LR
    RAW[Raw status text] --> K[Phrase key]
    K --> T1{Mapping of this workspace?}
    T1 -->|yes| USE[Use it]
    T1 -->|no| T2{Exact carrier rule?}
    T2 -->|yes| USE
    T2 -->|no| T3{Keyword rule?}
    T3 -->|yes| USE
    T3 -->|no| U[Store UNKNOWN, mark as pending]
    U --> M[Background call to the model]
    M -->|"confidence 0.80 or more"| AP[Apply to past events]
    M -->|lower| RQ[Review queue]
    M -->|provider unavailable| WAIT[Stay pending, try later]
    RQ --> H[Person corrects] --> AP
```

## 4. Deployment

```mermaid
flowchart TB
    subgraph CLIENTS[Clients]
        BROWSER[Browser]
        SERVER[Tenant server]
        CARRIER[Carrier]
    end
    subgraph RENDER[Render free tier]
        STATIC["Static site: React dashboard and public tracking page"]
        WEB["Web service: Docker container, API and workers in one process, 512 MB"]
    end
    subgraph NEON[Neon free tier]
        DB[("PostgreSQL: public and pgboss schemas")]
    end
    LLM[Language model provider]
    BROWSER --> STATIC
    BROWSER -->|HTTPS| WEB
    SERVER -->|HTTPS| WEB
    CARRIER -->|HTTPS| WEB
    WEB -->|TLS, direct connection| DB
    WEB -->|HTTPS| LLM
```

Local development uses Docker Compose with three containers: `api` (host port 8082), `web` (5182) and `db` (5442).

The service connects to PostgreSQL directly and not through a transaction pooler. The application pool has 8 connections and the queue pool has 4.

### Sleep and wake

Free web services stop after about 15 minutes without inbound traffic. While the process sleeps nothing is polled or sent.

1. All due times (`next_poll_at`, `next_attempt_at`, `next_push_at`, `next_run_at`) are columns. The first scheduler pass after start picks up everything that is overdue.
2. Missed periods are not replayed one by one. An overdue poll runs once and the next time is counted from now.
3. Catch up is limited to 200 shipments per pass, and the carrier rate limits still apply.
4. A carrier webhook that arrives during sleep may time out. Polling finds the same events later. This is why webhooks reduce delay but are never the only source.
5. The dashboard shows a "waking the server" state until `/health` answers.
6. No keep alive pinger is used. Retries that fall due during sleep are late, and the README says so. An always on instance removes the limitation without a code change.

## 5. Security overview

| Threat | Control |
|---|---|
| Reading another workspace's data | Every query is filtered by tenant, foreign ids answer 404 |
| Stolen database copy | API keys and refresh tokens are hashed, credentials and secrets are encrypted with AES 256 GCM and a key from the environment |
| Webhook URL pointing at internal systems | https only, address checks at connection time, no redirects |
| Forged carrier webhook | Secret key in the URL and a verified signature or token |
| Forged outbound webhook | HMAC signature with timestamp |
| Leaked inbound URL | The key alone is not enough, is hidden in logs and can be replaced |
| Guessing public tracking links | 128 random bits, limited data, rate limit |
| Personal data in carrier payloads | Known personal fields are removed before storage, and numbers and addresses are masked before text reaches a model |
| Misuse of the shared demo login | Demo restrictions and a reset every six hours |

## 6. Known limits

1. One process does everything. The claims and locks are safe for several instances, but the API rate limiter counts per process.
2. Outbound delivery is at least once. Receivers use `webhook-id` to drop repeats.
3. Intermediate statuses found in one poll produce one webhook for the net change. The body lists every new event.
4. A carrier phrase that contains a person's name is stored as received in the event.
