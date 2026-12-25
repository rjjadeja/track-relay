# 7. Outbound webhooks follow Standard Webhooks

Status: accepted, December 2026

## Context
Receivers must check the origin of a webhook and protect themselves against replays. A format of our own would need verification code for every language.

## Decision
Use the Standard Webhooks format: headers `webhook-id`, `webhook-timestamp` and `webhook-signature`, HMAC SHA 256 over id, timestamp and body, and secrets with the prefix `whsec_`. Failed deliveries are retried up to eight times within about 21 hours.

## Consequences
- Receivers can use existing libraries.
- During a secret rotation each request carries two signatures for 24 hours.
- The body carries a sequence number, because order is not guaranteed.
