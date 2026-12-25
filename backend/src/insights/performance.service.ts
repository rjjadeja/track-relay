import { Injectable } from '@nestjs/common';
import { CarrierRegistry } from '../carriers/registry.js';
import { addSeconds, Clock } from '../common/clock.js';
import { CANONICAL_STATUSES, isTerminal } from '../common/status.js';
import { PrismaService } from '../database/prisma.service.js';

const DAY = 86_400;
const HOUR = 3600;

interface CarrierRow {
  carrier_code: string;
  shipments: number;
  delivered: number;
  in_progress: number;
  returned: number;
  with_failed_attempt: number;
  median_seconds: number | null;
  p95_seconds: number | null;
  open_stuck: number;
}

interface WeekRow {
  carrier_code: string;
  week_start: string;
  shipments: number;
  delivered: number;
  median_seconds: number | null;
}

@Injectable()
export class PerformanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: CarrierRegistry,
    private readonly clock: Clock,
  ) {}

  async summary(tenantId: string) {
    const now = this.clock.now();
    const [byStatus, deliveredLast7Days, insights, mappingsToReview, failedDeliveries] =
      await Promise.all([
        this.prisma.shipment.groupBy({
          by: ['currentStatus'],
          where: { tenantId },
          _count: { _all: true },
        }),
        this.prisma.shipment.count({
          where: {
            tenantId,
            currentStatus: 'DELIVERED',
            lastEventAt: { gte: addSeconds(now, -7 * DAY) },
          },
        }),
        this.prisma.shipmentInsight.groupBy({
          by: ['type'],
          where: { tenantId, state: 'OPEN' },
          _count: { _all: true },
        }),
        this.prisma.statusMapping.count({ where: { tenantId, reviewed: false } }),
        this.prisma.webhookDelivery.count({
          where: { tenantId, status: 'FAILED', completedAt: { gte: addSeconds(now, -DAY) } },
        }),
      ]);
    const counts = new Map(byStatus.map((row) => [row.currentStatus, row._count._all]));
    const statuses = CANONICAL_STATUSES.map((status) => ({
      status,
      count: counts.get(status) ?? 0,
    }));
    const sum = (rows: typeof statuses) => rows.reduce((total, row) => total + row.count, 0);
    const open = (type: string) => insights.find((row) => row.type === type)?._count._all ?? 0;
    return {
      totalShipments: sum(statuses),
      activeShipments: sum(statuses.filter((row) => !isTerminal(row.status))),
      deliveredLast7Days,
      byStatus: statuses,
      openStuck: open('STUCK'),
      openFailedDeliveries: open('FAILED_DELIVERY'),
      mappingsToReview,
      failedWebhookDeliveriesLast24h: failedDeliveries,
    };
  }

  /** Shipments that were created in the period, by carrier. */
  async byCarrier(tenantId: string, periodDays: number) {
    const generatedAt = this.clock.now();
    const since = addSeconds(generatedAt, -periodDays * DAY);
    const [carriers, weeks] = await Promise.all([
      this.carrierRows(tenantId, since),
      this.weekRows(tenantId, since),
    ]);
    return {
      periodDays,
      generatedAt,
      carriers: carriers.map((row) => ({
        carrier: this.registry.refOf(row.carrier_code),
        shipments: row.shipments,
        delivered: row.delivered,
        inProgress: row.in_progress,
        returned: row.returned,
        deliveredRate: rate(row.delivered, row.delivered + row.returned),
        failedAttemptRate: rate(row.with_failed_attempt, row.shipments),
        medianTransitHours: toHours(row.median_seconds),
        p95TransitHours: toHours(row.p95_seconds),
        openStuck: row.open_stuck,
        weekly: weeks
          .filter((week) => week.carrier_code === row.carrier_code)
          .map((week) => ({
            weekStart: week.week_start,
            shipments: week.shipments,
            delivered: week.delivered,
            medianTransitHours: toHours(week.median_seconds),
          })),
      })),
    };
  }

  private carrierRows(tenantId: string, since: Date): Promise<CarrierRow[]> {
    return this.prisma.$queryRaw<CarrierRow[]>`
      WITH base AS (
        SELECT s.id, s.carrier_code, s.current_status, t.transit, t.failed
          FROM shipment s
          LEFT JOIN LATERAL (
            SELECT EXTRACT(EPOCH FROM min(event_time) FILTER (WHERE canonical_status = 'DELIVERED')
                     - min(event_time) FILTER (WHERE canonical_status = 'PICKED_UP'))::float8
                     * s.time_scale AS transit,
                   bool_or(canonical_status = 'FAILED_ATTEMPT') AS failed
              FROM tracking_event WHERE shipment_id = s.id) t ON true
         WHERE s.tenant_id = ${tenantId}::uuid AND s.created_at >= ${since}::timestamptz)
      SELECT carrier_code, count(*)::int AS shipments,
             (count(*) FILTER (WHERE current_status = 'DELIVERED'))::int AS delivered,
             (count(*) FILTER (WHERE current_status NOT IN ('DELIVERED', 'RTO_DELIVERED', 'CANCELLED')))::int
               AS in_progress,
             (count(*) FILTER (WHERE current_status = 'RTO_DELIVERED'))::int AS returned,
             (count(*) FILTER (WHERE failed))::int AS with_failed_attempt,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY transit) AS median_seconds,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY transit) AS p95_seconds,
             (count(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM shipment_insight i
                WHERE i.shipment_id = base.id AND i.type = 'STUCK' AND i.state = 'OPEN')))::int AS open_stuck
        FROM base GROUP BY carrier_code ORDER BY carrier_code`;
  }

  private weekRows(tenantId: string, since: Date): Promise<WeekRow[]> {
    return this.prisma.$queryRaw<WeekRow[]>`
      SELECT s.carrier_code,
             to_char(date_trunc('week', s.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS week_start,
             count(*)::int AS shipments,
             (count(*) FILTER (WHERE s.current_status = 'DELIVERED'))::int AS delivered,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY t.transit) AS median_seconds
        FROM shipment s
        LEFT JOIN LATERAL (
          SELECT EXTRACT(EPOCH FROM min(event_time) FILTER (WHERE canonical_status = 'DELIVERED')
                   - min(event_time) FILTER (WHERE canonical_status = 'PICKED_UP'))::float8
                   * s.time_scale AS transit
            FROM tracking_event WHERE shipment_id = s.id) t ON true
       WHERE s.tenant_id = ${tenantId}::uuid AND s.created_at >= ${since}::timestamptz
       GROUP BY 1, 2 ORDER BY 1, 2`;
  }
}

function rate(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 10_000) / 10_000;
}

function toHours(seconds: number | null): number | null {
  return seconds === null ? null : Math.round((seconds / HOUR) * 100) / 100;
}
