# 4. Events are identified by a hash of normalised content

Status: accepted, December 2026

## Context
Carriers rarely send event ids. The same scan can arrive by poll and by webhook, several times, with other spelling, time zone or without a location.

## Decision
Hash the carrier, tracking number, raw status, time and location after normalisation, and make the hash unique per shipment. While the shipment row is locked, also treat an event as known if status text and time are equal and one of the two locations is missing.

## Consequences
- Repeats are harmless on every path, also in parallel.
- The remark is not part of the identity. A changed remark does not create an event.
- An adapter has to use the same carrier field for the status on both paths.
- If a carrier corrects the time of a scan, both versions stay in the timeline.
