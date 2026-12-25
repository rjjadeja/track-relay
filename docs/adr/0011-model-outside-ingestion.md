# 11. The language model works in the background

Status: accepted, December 2026

## Context
Model providers are slow, limited and sometimes down. Tracking must not depend on them.

## Decision
Ingestion uses stored mappings, exact rules and keyword rules only. Unknown text is stored as `UNKNOWN` and marked as pending. A background sweep calls the model within a small budget and applies accepted answers through the same path as a correction by a person. Failed delivery remarks go through keyword rules first and to the model only when none matches.

## Consequences
- Without a key everything works, and pending items wait.
- An unknown status can be visible for a short time before it is corrected.
- One mechanism covers model answers and corrections.
- Answers are limited to fixed values, so text in a carrier phrase cannot do more than cause a wrong label.
