import { Injectable } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { PrismaService } from '../database/prisma.service.js';
import { CarrierErrorKind } from './adapter.js';

const FAILURE_THRESHOLD = 5;
const FIRST_PAUSE_SECONDS = 60;
const LONGEST_PAUSE_SECONDS = 1800;
const COUNTED_FAILURES: CarrierErrorKind[] = ['TIMEOUT', 'NETWORK', 'HTTP_5XX', 'MALFORMED'];

/** One breaker per carrier. Its state is a row, so all instances share it. */
@Injectable()
export class CircuitBreaker {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  /** Only failures of the carrier count, not those of one account or request. */
  counts(kind: CarrierErrorKind): boolean {
    return COUNTED_FAILURES.includes(kind);
  }

  async recordSuccess(carrierCode: string): Promise<void> {
    await this.prisma.carrierRuntime.updateMany({
      where: {
        carrierCode,
        OR: [{ circuit: 'HALF_OPEN' }, { circuit: 'CLOSED', consecutiveFailures: { gt: 0 } }],
      },
      data: {
        circuit: 'CLOSED',
        consecutiveFailures: 0,
        openCount: 0,
        openUntil: null,
        probeUntil: null,
        lastError: null,
      },
    });
  }

  async recordFailure(carrierCode: string, kind: CarrierErrorKind): Promise<void> {
    const now = this.clock.now();
    await this.prisma.$executeRaw`
      UPDATE carrier_runtime r
         SET consecutive_failures = r.consecutive_failures + 1,
             circuit = CASE WHEN o.opens THEN 'OPEN'::circuit_state ELSE r.circuit END,
             open_count = r.open_count + CASE WHEN o.opens THEN 1 ELSE 0 END,
             open_until = CASE WHEN o.opens
               THEN ${now}::timestamptz + make_interval(secs =>
                 LEAST(${FIRST_PAUSE_SECONDS}::int * power(2, LEAST(r.open_count, 20)), ${LONGEST_PAUSE_SECONDS}::int))
               ELSE r.open_until END,
             probe_until = NULL,
             last_error = ${kind},
             updated_at = ${now}::timestamptz
        FROM (SELECT carrier_code,
                     circuit = 'HALF_OPEN'
                     OR (circuit = 'CLOSED' AND consecutive_failures + 1 >= ${FAILURE_THRESHOLD}::int) AS opens
                FROM carrier_runtime WHERE carrier_code = ${carrierCode} FOR UPDATE) o
       WHERE r.carrier_code = o.carrier_code`;
  }

  /** Carriers whose pause is over and that this instance may test with one call. */
  async claimProbes(): Promise<string[]> {
    const now = this.clock.now();
    const rows = await this.prisma.$queryRaw<{ carrier_code: string }[]>`
      UPDATE carrier_runtime
         SET circuit = 'HALF_OPEN',
             probe_until = ${now}::timestamptz + interval '2 minutes',
             updated_at = ${now}::timestamptz
       WHERE (circuit = 'OPEN' AND open_until <= ${now}::timestamptz)
          OR (circuit = 'HALF_OPEN' AND (probe_until IS NULL OR probe_until < ${now}::timestamptz))
      RETURNING carrier_code`;
    return rows.map((row) => row.carrier_code);
  }

  /** Nothing is due to test with, so the next real call decides. */
  async closeWithoutProbe(carrierCode: string): Promise<void> {
    await this.prisma.carrierRuntime.updateMany({
      where: { carrierCode, circuit: 'HALF_OPEN' },
      data: { circuit: 'CLOSED', consecutiveFailures: FAILURE_THRESHOLD - 1, probeUntil: null },
    });
  }
}
