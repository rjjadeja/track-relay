# 6. Status mappings belong to a workspace

Status: accepted, December 2026

## Context
Unknown texts are mapped by rules, by a language model and by people. If all workspaces shared one table, one user could change the shipments of others. This matters most with a public demo login.

## Decision
Each workspace has its own mapping rows. Rules that ship with an adapter are global and read only. Answers of the model are cached by input, across workspaces. A correction updates the row, raises its version and starts a job that updates past events.

## Consequences
- A correction cannot leave the workspace.
- A distinct phrase still costs one model call, because of the cache.
- Rows are repeated between workspaces, which costs little.
- Ingestion holds a share lock on the mapping, so no event can miss a correction made at the same moment.
