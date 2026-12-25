# 12. Framework versions

Status: accepted, December 2026

## Context
Versions were checked in the npm registry in December 2026.

## Decision
| Package | Version | Reason |
|---|---|---|
| Node.js | 26 LTS | Current long term support release |
| NestJS | 12.7 | Current release. It is published as ES modules |
| Prisma | 7.10 with `@prisma/adapter-pg` | Release 8 is new, replaces the client API and drops features used here. The queue library's adapter works with a Prisma 7 transaction |
| pg-boss | 12.43 | Accepts a transaction per call. Needs Node.js 22.12 or newer |
| Zod | 4.6 | Validation |
| React | 19 | Dashboard |

The backend is an ES module project. Validation uses a small Zod pipe of its own, because `nestjs-zod` does not list NestJS 12 as supported.

## Consequences
- Jest has to run ES modules. If that proves unstable, NestJS 11, which uses CommonJS, is the fallback, and nothing else in the design changes.
- Moving to Prisma 8 later is a separate project.
