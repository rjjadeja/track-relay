# 10. Storage of secrets and sessions

Status: accepted, December 2026

## Context
The service holds API keys, passwords, carrier credentials and signing secrets. Dashboard and API run on different sites, where browsers block third party cookies.

## Decision
- API keys and refresh tokens: random, stored as SHA-256, shown once.
- Passwords: Argon2id.
- Credentials and secrets that must be readable: AES 256 GCM in a versioned envelope with a key id. The row's identity is authenticated with the value.
- Sessions: access token of 15 minutes in memory, refresh token of 7 days in the browser's storage, single use, with detection of reuse.

## Consequences
- A copy of the database gives no usable secrets.
- The encryption key can be rotated without downtime.
- A script injection could read the refresh token. A strict content security policy and rotation reduce the risk. With both parts on one domain, a cookie that scripts cannot read would be better.
