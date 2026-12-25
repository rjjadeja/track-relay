# 1. PostgreSQL for data and for the job queue

Status: accepted, December 2026

## Context
Shipments, events, accounts and webhooks are relational, and ingestion must be idempotent. The service also needs delayed jobs and retries. Hosting is free tier, so every extra service has a price in limits and upkeep.

## Decision
Use PostgreSQL as the only store. Raw carrier payloads are `jsonb`. Jobs run on `pg-boss`, which keeps its queues in the same database.

## Consequences
- Unique constraints and row locks give idempotency without extra tools.
- A job can be created in the same transaction as the data it belongs to (see 3).
- No Redis to run. Queue traffic adds load to the database, which is acceptable at this scale.
- A document database was rejected because only the raw payload has a variable shape.
