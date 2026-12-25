# Deployment

The live installation uses free plans: [Render](https://render.com) runs the API and serves the website, [Neon](https://neon.com) holds the database. The API and the database are both in Singapore. `render.yaml` describes both Render services.

```mermaid
flowchart LR
    P[Push to main] --> T[Tests, secret scan, images, browser tests]
    T -->|all green| D[Deploy job]
    D --> A[API on Render]
    D --> W[Website on Render]
    A --> N[(Neon PostgreSQL)]
    D --> H[Health check of the live site]
```

## First installation

1. **Database.** Create a Neon project in the region of the API and a database named `track_relay`. Copy the direct connection string, not the pooled one: the job queue and the migrations need a session of their own. The container applies the migrations when it starts.
2. **Services.** In Render choose New, then Blueprint, and select this repository. Enter the values that `render.yaml` leaves open:

   | Service | Variable | Value |
   |---|---|---|
   | API | `DATABASE_URL` | The connection string from step 1 |
   | API | `APP_ENCRYPTION_KEY` | Output of `openssl rand -base64 32`. Keep it: without it stored carrier credentials cannot be read |
   | API | `PUBLIC_API_URL` | Address of the API, without a slash at the end |
   | API | `PUBLIC_WEB_URL` | Address of the website, without a slash at the end |
   | API | `LLM_API_KEY` | Optional. Without it rules and people decide |
   | Website | `VITE_API_URL` | Address of the API |

   Render may add letters to a name that is taken, so check both addresses. The website reads its variable when it is built. Deploy it again after a change.
3. **Automatic deploys.** Add the secret `RENDER_API_KEY` to the GitHub repository, and the variables `RENDER_API_SERVICE`, `RENDER_WEB_SERVICE` (service ids that start with `srv-`), `API_URL` and `WEB_URL`.

## Every later version

A push to `main` deploys by itself once all checks have passed. The deploy job starts one Render deploy per service for exactly that commit, waits until it is live and then calls the live health check. Render keeps the previous version running until the new one is healthy.

To return to an earlier version, choose Rollback on an earlier deploy in Render. Migrations only move forward, so check that the older version can work with the current tables.

## Behind the proxy

Rate limits need the real address of the visitor. `CLIENT_IP_HEADER=CF-Connecting-IP` names the header that the network in front of Render sets. A request that brings its own value for this header is refused before it reaches the app. On another host, only name a header that the proxy always overwrites, or leave the variable empty.

## Monitoring with API Guardian

[API Guardian](https://github.com/rjjadeja/api-guardian) can watch the traffic of the API. Its Node.js SDK is built in and switched off. Set these variables on the API service to use it:

| Variable | Value |
|---|---|
| `API_GUARDIAN_ENABLED` | `true` |
| `API_GUARDIAN_URL` | Address of the API Guardian API |
| `API_GUARDIAN_KEY` | Ingestion key of the service that receives the reports |

The SDK sends time, method, route pattern, status, duration and response size of each request, together with hashes of the caller and of the last path parameter, and a shortened network address. It sends no bodies, query strings, header values or tokens. `/health` is left out. When API Guardian does not answer, Track Relay works as before and the reports are dropped after some attempts.

## Limits of the free plans

- The API sleeps after about 15 minutes without a visitor. The next request takes a minute or more, and the website says so while it waits. Nothing keeps the server awake on purpose.
- While it sleeps, nothing is polled or sent. Every schedule is a due time in the database, so overdue work is picked up when the server wakes, see [ADR 0002](adr/0002-schedules-as-data.md). A paid plan that does not sleep removes the delay without a change to the code.

## Checks after a deploy

```bash
curl https://track-relay-api.onrender.com/health
cd e2e && npm ci && npx playwright install chromium
WEB_URL=https://track-relay-jaqk.onrender.com npx playwright test demo
```

The browser tests named here only look at the demo and change nothing.
