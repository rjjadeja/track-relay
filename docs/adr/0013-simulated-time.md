# 13. The simulator is a carrier with accelerated time

Status: accepted, December 2026

## Context
Visitors have no carrier credentials and only a few minutes. Statistics about silence need realistic durations.

## Decision
The simulator implements the adapter interface and keeps its own data. Scripts are written in journey hours and run up to 1,440 times faster. Events carry the real time at which they happen. The shipment stores its time scale, and insights and polling intervals work in journey time.

## Consequences
- All of the product is used: polling, signed webhooks, duplicates, late events, outbound delivery.
- One set of rules fits real and accelerated shipments.
- The dashboard has to mark accelerated timelines, because their steps are seconds apart.
- With a seed a journey is fully predictable in tests.
