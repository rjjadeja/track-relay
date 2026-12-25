# 5. The shipment status is derived from all events

Status: accepted, December 2026

## Context
Events arrive late and out of order. Some carriers write two scans with the same second. Unknown texts occur. On a return journey a carrier may write a plain "delivered".

## Decision
Recompute the status from all events after every change. Order by event time, then by a fixed rank of statuses, then by arrival. Ignore `UNKNOWN` while anything else is known. After a return has started, read movement as `RTO_INITIATED` and delivery as `RTO_DELIVERED`.

## Consequences
- The result does not depend on arrival order, except for equal events, which have the same status anyway.
- The rule is a pure function and easy to test.
- A scan after `DELIVERED` reopens the shipment. This follows the carrier's own order.
- Events more than 15 minutes in the future are refused, since one wrong clock would block the status.
