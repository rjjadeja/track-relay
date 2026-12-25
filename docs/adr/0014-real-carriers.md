# 14. Real carriers only from public documentation

Status: accepted, December 2026

## Context
The project may use only public documentation or notes that may be published. The four carriers differ in what they publish.

## Decision
Build adapters for Shiprocket and Delhivery from their public documentation. Ship Blue Dart and Shadowfax as marked stubs that answer "not configured": the Blue Dart reference could not be read, and no public reference was found for Shadowfax. Sources and open questions are in `docs/carrier-apis/README.md`.

## Consequences
- Nobody can take a stub for a working integration.
- The two real adapters are tested with handwritten payloads, not with a live account. The README says so.
- A stub becomes an adapter when notes are added. Nothing else changes.
