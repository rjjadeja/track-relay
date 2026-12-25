# 3. Transactional outbox for outbound webhooks

Status: accepted, December 2026

## Context
If the service stores an event and then queues the webhook, a crash in between loses the webhook. In the other order, it can announce a change that was rolled back.

## Decision
The event, the new shipment status, the webhook record, one delivery row per endpoint and the queue jobs are written in one transaction. `pg-boss` accepts a database handle per call, so its insert joins the transaction. A sweep also queues deliveries again when they are overdue.

## Consequences
- An event without its delivery cannot exist.
- Delivery is at least once. The event id is stable, so receivers can drop repeats.
- The raw insert of the queue library runs through the ORM transaction. An integration test must prove that a rollback also removes the job.
