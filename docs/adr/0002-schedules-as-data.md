# 2. One process, and schedules stored as due times

Status: accepted, December 2026

## Context
Free web services sleep after about 15 minutes without traffic. Timers in memory and cron expressions stop with the process. The API and the workers share one instance.

## Decision
API and workers run in one process. Everything that has to happen later is a due time in a table. A loop looks for due rows every five seconds and claims them with `FOR UPDATE SKIP LOCKED` or a conditional update.

## Consequences
- After waking, the first pass finds all overdue work. Each item runs once, not once per missed period.
- Several instances could run at the same time without double work.
- The database is asked every few seconds while the process is awake. It can still suspend while the process sleeps.
- `pg-boss` schedules are not used, because one mechanism for all timing is easier to test.
- Work that falls due during sleep is late. An always on instance removes this.
