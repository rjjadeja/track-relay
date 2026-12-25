# Track Relay API

NestJS service with the API and its background workers in one process, on PostgreSQL. The design is in [docs/architecture](../docs/architecture/lld.md), the contract in [openapi.yaml](../docs/api/openapi.yaml).

## Run

Needs Node.js 24 or later and PostgreSQL 17.

```sh
docker compose up -d db              # in the parent directory, or use your own PostgreSQL
npm ci
cp .env.example .env                 # then set JWT_SECRET and APP_ENCRYPTION_KEY
npm run db:generate
npx --node-options=--env-file=.env prisma migrate deploy
npm run dev                          # http://localhost:8082, documentation at /api/docs
```

`docker compose up --build` in the parent directory starts the database, the API and the dashboard.

## Check

```sh
npm run lint
npm run typecheck
npm run test:unit
npm run test:integration
npm run test:coverage                # both suites
```

The integration tests need a PostgreSQL server and a user that may create databases. `DATABASE_URL` names it, by default `postgresql://track:track@localhost:5442/track_relay`. They create and drop the database `track_relay_test` there and touch no other. No other variable is needed, and nothing outside the machine is called.

## Add a carrier

The [guide](../docs/add-a-carrier.md) has a complete example. In short:

1. Write an adapter in `src/carriers/adapters` that implements `CarrierAdapter` from `src/carriers/adapter.ts`. `meta` holds the name, the credential fields, the call limit and the exact status texts. `track` gives one result per number and throws only `CarrierError`. `verifyWebhook` and `parseWebhook` are for carriers that send webhooks.
2. Add one line to `ADAPTERS` in `src/carriers/registry.ts`.

Detection, credentials, polling, webhooks, the circuit breaker and the dashboard read everything from the adapter. The test `AC-28.1` in `test/carriers.test.ts` does the same with a small example.
