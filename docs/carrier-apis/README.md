# Carrier API notes

This folder holds the notes that the carrier adapters are written from. An adapter is built only from public documentation or from notes placed here.

## Status of each carrier

Checked in December 2026.

| Carrier | Public tracking documentation | Adapter |
|---|---|---|
| Shiprocket | Yes. API reference, webhooks, status list and rate limits at <https://apidocs.shiprocket.in>, machine readable at <https://apidocs.shiprocket.in/api/v1/openapi.yaml> | Built from the documentation, needs an account to be used |
| Delhivery | Yes, for the Express API at <https://delhivery-express-api-doc.readme.io>: [tracking](https://delhivery-express-api-doc.readme.io/reference/order-tracking-api), [push API](https://delhivery-express-api-doc.readme.io/reference/tracking-via-push-api-webhook-1), [package lifecycle](https://delhivery-express-api-doc.readme.io/reference/package-lifecycle-1), [questions](https://delhivery-express-api-doc.readme.io/reference/frequently-asked-questions). Newer documents need a customer login, see [client developer portal](https://help.delhivery.com/docs/client-developer-portal-1) | Built from the documentation, needs an account to be used |
| Blue Dart | A tracking API is listed on the DHL developer portal at <https://developer.dhl.com/api-reference/bd-tracking-shipment>. The page could not be read when this project was designed, so the response format is not confirmed | Stub, answers "not configured" |
| Shadowfax | None found. Integration guides of other vendors say that the carrier hands out its token and documents to customers | Stub, answers "not configured" |

No adapter for a real carrier has been tested against a live account. Tests use handwritten payloads that follow the documentation.

## Open questions

**Delhivery**

1. Time zone of `ScanDateTime` and `StatusDateTime`. The adapter assumes India Standard Time.
2. Separator between several waybills in one request. The adapter uses a comma.
3. Whether `ScanType` and `Scan` in the tracking answer equal `StatusType` and `Status` in the push payload. Duplicate detection between the two paths depends on it.
4. Which pairs of type and status exist. Only the single values are documented.

**Shiprocket**

1. Whether every scan in the tracking answer has the fields `sr-status` and `sr-status-label`. The status guide lists them, the example of the multiple number call leaves them out.

## What to put here

One file per carrier, named `{carrier-code}.md`, with:

1. The source: a public URL, or a statement that the notes may be published, and the date.
2. Authentication: fields, header or parameter names, token lifetime.
3. The tracking request: method, URL, limits on numbers per call, an example with invented values.
4. The tracking answer: field names, time format and time zone, how an unknown number is reported.
5. Webhooks: body, how the sender proves its identity, expected answer, retries.
6. The list of status texts or codes with their meaning.
7. Rate limits and error answers.

## What must stay out

This repository is public. Never add credentials, real tracking numbers, personal data, documents that are confidential or available only under a contract, or source code of other systems.

## From notes to an adapter

1. Create `backend/src/carriers/adapters/{code}.adapter.ts` that implements `CarrierAdapter`.
2. Add it to `backend/src/carriers/registry.ts`.
3. Add handwritten payloads and a test for `track`, `parseWebhook`, `verifyWebhook` and `detect`.

See section 4 of the [low level design](../architecture/lld.md) for the rules of the interface.
