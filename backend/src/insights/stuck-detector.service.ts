import { Injectable } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { newId } from '../common/ids.js';
import { CanonicalStatus, TERMINAL_STATUSES } from '../common/status.js';
import { PrismaService } from '../database/prisma.service.js';
import { cut } from '../normalisation/text.js';
import { OutboxService } from '../webhooks-out/outbox.service.js';

const HOUR = 3600;
const MIN_SAMPLES = 20;
const SHORTEST_THRESHOLD = 6 * HOUR;
const LIMIT_PER_PASS = 200;
const MAX_EXAMPLE = 150;

const DEFAULT_THRESHOLD_HOURS: Partial<Record<CanonicalStatus, number>> = {
  INFO_RECEIVED: 72,
  PICKED_UP: 48,
  IN_TRANSIT: 72,
  OUT_FOR_DELIVERY: 24,
  FAILED_ATTEMPT: 48,
  EXCEPTION: 72,
  RTO_INITIATED: 120,
  UNKNOWN: 72,
};

interface SilentShipment {
  shipment_id: string;
  event_id: string;
  status: CanonicalStatus;
  raw_status: string;
  silence_seconds: number;
  threshold_seconds: number;
  sample_count: number;
}

export interface StuckDetails {
  status: CanonicalStatus;
  silenceSeconds: number;
  thresholdSeconds: number;
  sampleCount: number;
}

export function explainSilence(example: string, details: StuckDetails): string {
  const silence = Math.floor(details.silenceSeconds / HOUR);
  const threshold = Math.round(details.thresholdSeconds / HOUR);
  const comparison =
    details.sampleCount >= MIN_SAMPLES
      ? `95 percent of shipments move on within ${threshold} hours.`
      : `The usual limit is ${threshold} hours.`;
  return `No update for ${silence} hours since "${cut(example, MAX_EXAMPLE)}". ${comparison}`;
}

@Injectable()
export class StuckDetector {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly clock: Clock,
  ) {}

  async scan(): Promise<void> {
    for (const row of await this.findSilent()) await this.flag(row);
  }

  /** Compares the silence in journey time with the 95th percentile, or with the default. */
  private findSilent(): Promise<SilentShipment[]> {
    const now = this.clock.now();
    const statuses = Object.keys(DEFAULT_THRESHOLD_HOURS);
    const seconds = Object.values(DEFAULT_THRESHOLD_HOURS).map((hours) => hours * HOUR);
    return this.prisma.$queryRaw<SilentShipment[]>`
      WITH silent AS (
        SELECT s.id AS shipment_id, e.id AS event_id, e.canonical_status AS status, e.raw_status,
               FLOOR(EXTRACT(EPOCH FROM ${now}::timestamptz - s.last_event_at) * s.time_scale)::float8
                 AS silence_seconds,
               GREATEST(${SHORTEST_THRESHOLD}::int,
                 CASE WHEN t.sample_count >= ${MIN_SAMPLES}::int THEN t.p95_seconds ELSE d.seconds END)::int
                 AS threshold_seconds,
               COALESCE(t.sample_count, 0) AS sample_count
          FROM shipment s
          JOIN LATERAL (SELECT id, canonical_status, raw_status FROM tracking_event
                         WHERE shipment_id = s.id
                         ORDER BY event_time DESC, arrival_seq DESC LIMIT 1) e ON true
          JOIN unnest(${statuses}::text[], ${seconds}::int[]) AS d(status, seconds)
            ON d.status = e.canonical_status::text
          LEFT JOIN transit_stat t
            ON t.carrier_code = s.carrier_code AND t.status = e.canonical_status
         WHERE s.current_status <> ALL(${TERMINAL_STATUSES}::canonical_status[])
           AND NOT EXISTS (SELECT 1 FROM shipment_insight i
                            WHERE i.shipment_id = s.id AND i.type = 'STUCK'
                              AND i.anchor_event_id = e.id))
      SELECT * FROM silent WHERE silence_seconds > threshold_seconds
       ORDER BY silence_seconds DESC LIMIT ${LIMIT_PER_PASS}`;
  }

  /** The insight and its webhook belong together. An existing insight is never repeated. */
  private async flag(row: SilentShipment): Promise<void> {
    const details: StuckDetails = {
      status: row.status,
      silenceSeconds: row.silence_seconds,
      thresholdSeconds: row.threshold_seconds,
      sampleCount: row.sample_count,
    };
    const now = this.clock.now();
    const id = newId();
    const explanation = explainSilence(row.raw_status, details);
    await this.prisma.withTransaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM shipment WHERE id = ${row.shipment_id}::uuid FOR UPDATE`;
      const shipment = await tx.shipment.findUnique({ where: { id: row.shipment_id } });
      const latest = await tx.trackingEvent.findFirst({
        where: { shipmentId: row.shipment_id },
        orderBy: [{ eventTime: 'desc' }, { arrivalSeq: 'desc' }],
        select: { id: true },
      });
      if (!shipment || latest?.id !== row.event_id) return;
      const { count } = await tx.shipmentInsight.createMany({
        data: {
          id,
          tenantId: shipment.tenantId,
          shipmentId: shipment.id,
          type: 'STUCK',
          anchorEventId: row.event_id,
          details: { ...details },
          explanation,
          explanationSource: 'TEMPLATE',
          aiState: 'PENDING',
          aiNextAttemptAt: now,
          detectedAt: now,
        },
        skipDuplicates: true,
      });
      if (count === 0) return;
      const { silenceSeconds, thresholdSeconds } = details;
      await this.outbox.stuck(tx, shipment, { id, silenceSeconds, thresholdSeconds, explanation });
    });
  }
}
