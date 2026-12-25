# 9. Inbound URL key plus verification

Status: accepted, December 2026

## Context
A carrier webhook carries no tenant. The URL has to say whose it is. URLs appear in logs and in carrier portals, so a key in a URL can leak. Shiprocket refuses URLs that contain certain words and letter pairs.

## Decision
The URL holds a random key per carrier account. The key only identifies the account. Every request must also pass the signature or token check of the carrier. The key is stored as a hash for lookup and encrypted for display, removed from logs, and can be replaced. It uses hexadecimal characters only, and the carrier part of the URL is a slug that can differ from the carrier code.

## Consequences
- A leaked URL alone does not allow fake events.
- A carrier without any check cannot use webhooks. It is polled.
- All failures look the same from outside, so keys cannot be tested by guessing.
