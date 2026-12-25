# Test report

Figures from GitHub Actions, 25 December 2026. Every push runs all of these again, and the run shows the current numbers.

| Suite | Tests | Result |
|---|---|---|
| Backend, unit | 224 | All pass |
| Backend, integration with PostgreSQL | 135 | All pass |
| Dashboard, components and logic | 83 | All pass |
| Browser, whole application | 4 | All pass |

Backend coverage from both suites together: **99.1% of lines, 84.3% of branches**.

## What must never go wrong

| Situation | Where |
|---|---|
| The same webhook five times gives one event and one delivery | `inbound.test.ts` |
| Late events end in the right order with the right status | `inbound.test.ts`, `simulator.test.ts` |
| Polling and a webhook report the same event once | `inbound.test.ts` |
| A status change and its queue job are saved together or not at all | `transactional-queue.test.ts` |
| Overdue work is found after a restart | `restart.test.ts` |
| A webhook with a wrong signature stores nothing | `inbound.test.ts` |
| One workspace cannot see anything of another | `auth.test.ts`, `shipments.test.ts` |

## Other areas

| Area | Where |
|---|---|
| Carrier errors, timeouts, rate limits and the circuit breaker, which never affect another carrier | `polling.test.ts` |
| Outbound webhooks: signature, schedule of the attempts, replay, test receiver | `webhooks.test.ts` |
| Credentials, roles, API key scopes | `auth.test.ts`, `carriers.test.ts` |
| A new carrier needs one adapter and nothing else | `carriers.test.ts` |
| Unknown phrases, answers of the language model, corrections by a person | `mappings.test.ts` |
| Stuck and failed parcels, carrier performance | `insights.test.ts` |
| Reports to API Guardian: off by default, and without content or identities | `traffic-report.test.ts` |
| Answers match `openapi.yaml` | `contract.test.ts` and the shared test client |

## In the browser

Playwright drives the containers of `docker compose`:

1. A new workspace creates an API key and uses it, adds a webhook endpoint, sends a parcel for each scenario, follows one until it is delivered, opens the page for the recipient, sends a webhook again and corrects a status phrase.
2. A visitor opens the demo and looks around.
3. Pages of a workspace ask a stranger to sign in.
4. An unknown tracking page reveals nothing.

## On the live site

Checked on 25 December 2026 after the first deploy, at 1440 times the normal speed:

| Scenario | Result | Events | Webhooks |
|---|---|---|---|
| Normal delivery | Delivered | 7 | 5 sent, all accepted |
| Delayed in transit | Delivered | 9 | 7 sent, all accepted |
| Two failed attempts, then return | Returned to sender | 12 | 9 sent, all accepted |
| Stuck without updates | In transit, flagged as stuck | 4 | 4 sent, all accepted |
| Duplicate and late events | Delivered, and still delivered after a late event | 7 | 5 sent, all accepted |

- An unknown phrase was classified by the language model, and stuck parcels got a short explanation.
- 40 wrong logins sent at once, each with a different made up client address: 5 were answered and 35 refused by the rate limit.

## Known gaps

- The Shiprocket and Delhivery adapters were only tested with handwritten answers that follow the public documentation, never with a live account.
- Browser tests run in Chromium only.
- There is no load test. The free server has a tenth of a processor, so its speed says little about the application.
- The language model is replaced by a stub in the automatic tests.
