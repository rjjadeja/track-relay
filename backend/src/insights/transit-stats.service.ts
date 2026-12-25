import { Injectable } from '@nestjs/common';
import { addSeconds, Clock } from '../common/clock.js';
import { PrismaService } from '../database/prisma.service.js';

const HISTORY_SECONDS = 90 * 86_400;

/** Measures how long shipments of each carrier stay in each status, in journey time. */
@Injectable()
export class TransitStats {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  async compute(): Promise<void> {
    const now = this.clock.now();
    const since = addSeconds(now, -HISTORY_SECONDS);
    await this.prisma.withTransaction(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO transit_stat (carrier_code, status, sample_count, p50_seconds, p95_seconds, computed_at)
        SELECT carrier_code, canonical_status, count(*)::int,
               round(percentile_cont(0.5) WITHIN GROUP (ORDER BY gap))::int,
               round(percentile_cont(0.95) WITHIN GROUP (ORDER BY gap))::int,
               ${now}::timestamptz
          FROM (SELECT e.carrier_code, e.canonical_status,
                       EXTRACT(EPOCH FROM lead(e.event_time) OVER (
                         PARTITION BY e.shipment_id ORDER BY e.event_time, e.arrival_seq)
                         - e.event_time)::float8 * s.time_scale AS gap
                  FROM tracking_event e JOIN shipment s ON s.id = e.shipment_id
                 WHERE e.event_time >= ${since}::timestamptz) gaps
         WHERE gap IS NOT NULL AND canonical_status <> 'UNKNOWN'
         GROUP BY carrier_code, canonical_status
        ON CONFLICT (carrier_code, status) DO UPDATE
           SET sample_count = excluded.sample_count, p50_seconds = excluded.p50_seconds,
               p95_seconds = excluded.p95_seconds, computed_at = excluded.computed_at`;
      await tx.transitStat.deleteMany({ where: { computedAt: { lt: now } } });
    });
  }
}
