# 8. Checks at connection time for tenant supplied URLs

Status: accepted, December 2026

## Context
Tenants enter the webhook URL. A hostile one could make the service call internal addresses or cloud metadata, or change its DNS answer after a check.

## Decision
Allow only https on port 443. Check addresses when the URL is saved and again inside the `lookup` function of the HTTP client, which passes on only the addresses it has checked. Check hosts that are IP addresses separately. Never follow redirects.

## Consequences
- A name that changes its address after the check does not help an attacker.
- Receivers behind a redirect must register the final URL.
- Local tests need an allow list, which only the operator can set.
- The built in test receiver is reachable through one fixed URL prefix.
