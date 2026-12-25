import { Injectable } from '@nestjs/common';
import type { RawTrackingResult } from '../carriers/adapter.js';
import { CarrierRegistry } from '../carriers/registry.js';
import { Clock } from '../common/clock.js';
import { newId } from '../common/ids.js';
import { RandomSource } from '../common/random.js';
import { PrismaService, Tx } from '../database/prisma.service.js';
import type { Shipment, TrackingEvent } from '../generated/prisma/client.js';
import { findDuplicate, PreparedEvent, prepareEvents } from '../normalisation/events.js';
import { MappingResolver } from '../normalisation/mapping-resolver.service.js';
import { removePersonalFields } from './personal-fields.js';
import { nextPollAt } from './poll-schedule.js';
import { Projection, ShipmentProjector } from './shipment-projector.service.js';

export type ShipmentKey = Pick<Shipment, 'id' | 'tenantId' | 'carrierCode' | 'trackingNumber'>;

export type IngestContext =
  | { source: 'WEBHOOK'; rawPayloadId: string }
  | { source: 'POLL'; leaseToken?: string; silent?: boolean };

export interface IngestOutcome {
  inserted: number;
  skipped: string[];
}

interface MergeResult {
  added: PreparedEvent[];
  completed: Map<string, { location: string | null; locationNorm: string; remark: string | null }>;
}

const NOTHING: IngestOutcome = { inserted: 0, skipped: [] };

/** The only code that writes tracking events. Polls, webhooks and seeds use it. */
@Injectable()
export class IngestionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: CarrierRegistry,
    private readonly mappings: MappingResolver,
    private readonly projector: ShipmentProjector,
    private readonly clock: Clock,
    private readonly random: RandomSource,
  ) {}

  async ingest(
    key: ShipmentKey,
    result: RawTrackingResult,
    context: IngestContext,
  ): Promise<IngestOutcome> {
    const { prepared, skipped } = prepareEvents(result.events, {
      carrierCode: key.carrierCode,
      trackingNumber: key.trackingNumber,
      precision: this.registry.get(key.carrierCode).meta.eventTimePrecision,
      now: this.clock.now(),
    });
    const phrases = new Map(prepared.map((event) => [event.phraseKey, event.rawStatus]));
    const mappingIds = await this.mappings.resolve(key.tenantId, key.carrierCode, phrases);

    return this.prisma.withTransaction(async (tx) => {
      const shipment = await lockShipment(tx, key.tenantId, key.id);
      if (!shipment) return NOTHING;
      const statuses = await this.mappings.lockStatuses(tx, [...new Set(mappingIds.values())]);
      const known = await tx.trackingEvent.findMany({ where: { shipmentId: shipment.id } });
      const { added, completed } = merge(known, prepared);

      for (const [id, data] of completed) {
        await tx.trackingEvent.update({ where: { id }, data });
      }
      let projection: Projection | undefined;
      if (added.length > 0) {
        const rawPayloadId =
          context.source === 'WEBHOOK'
            ? context.rawPayloadId
            : await this.storePayload(tx, shipment, result.raw, skipped);
        const rows = added.map((event) => {
          const mappingId = mappingIds.get(event.phraseKey)!;
          const { phraseKey: _phraseKey, ...columns } = event;
          return {
            ...columns,
            id: newId(),
            tenantId: shipment.tenantId,
            shipmentId: shipment.id,
            carrierCode: shipment.carrierCode,
            canonicalStatus: statuses.get(mappingId)!,
            mappingId,
            rawPayloadId,
            source: context.source,
            receivedAt: this.clock.now(),
          };
        });
        await tx.trackingEvent.createMany({ data: rows, skipDuplicates: true });
        projection = await this.projector.project(tx, shipment, {
          cause: 'TRACKING_UPDATE',
          newEventIds: rows.map((row) => row.id),
          silent: context.source === 'POLL' && context.silent,
        });
      } else if (completed.size > 0) {
        projection = await this.projector.project(tx, shipment, {
          cause: 'TRACKING_UPDATE',
          newEventIds: [],
        });
      }
      await this.schedule(tx, shipment, projection, added.length > 0, context);
      return { inserted: added.length, skipped };
    });
  }

  private async storePayload(tx: Tx, shipment: Shipment, raw: unknown, skipped: string[]) {
    const now = this.clock.now();
    const payload = await tx.rawPayload.create({
      data: {
        id: newId(),
        tenantId: shipment.tenantId,
        carrierCode: shipment.carrierCode,
        shipmentId: shipment.id,
        source: 'POLL',
        payload: removePersonalFields(raw),
        state: 'PROCESSED',
        error: describeSkipped(skipped),
        receivedAt: now,
        processedAt: now,
      },
    });
    return payload.id;
  }

  /** Only the worker that holds the lease reports a poll. A webhook moves the next poll. */
  private async schedule(
    tx: Tx,
    shipment: Shipment,
    projection: Projection | undefined,
    hasNews: boolean,
    context: IngestContext,
  ): Promise<void> {
    const isPoll =
      context.source === 'POLL' &&
      (context.leaseToken === undefined || context.leaseToken === shipment.pollLeaseToken);
    if (!isPoll && !hasNews) return;

    const now = this.clock.now();
    const unchangedPolls = hasNews ? 0 : shipment.unchangedPolls + 1;
    await tx.shipment.update({
      where: { id: shipment.id },
      data: {
        unchangedPolls,
        nextPollAt: nextPollAt(
          {
            status: projection?.status ?? shipment.currentStatus,
            lastEventAt: projection ? projection.lastEventAt : shipment.lastEventAt,
            createdAt: shipment.createdAt,
            timeScale: shipment.timeScale,
            unchangedPolls,
          },
          now,
          this.random.fraction(),
        ),
        ...(isPoll
          ? { lastPolledAt: now, pollFailures: 0, pollLeaseToken: null, pollLeaseUntil: null }
          : {}),
      },
    });
  }
}

export async function lockShipment(tx: Tx, tenantId: string, id: string): Promise<Shipment | null> {
  await tx.$queryRaw`
    SELECT id FROM shipment WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`;
  return tx.shipment.findFirst({ where: { id, tenantId } });
}

export function describeSkipped(skipped: string[]): string | null {
  return skipped.length === 0 ? null : skipped.join('; ').slice(0, 300);
}

/** Sorts out repeats. A known event takes over a location or remark that it lacks. */
function merge(known: TrackingEvent[], incoming: PreparedEvent[]): MergeResult {
  const added: PreparedEvent[] = [];
  const completed: MergeResult['completed'] = new Map();
  for (const event of incoming) {
    const fresh = findDuplicate(added, event);
    const stored = fresh ? undefined : findDuplicate(known, event);
    const target = fresh ?? stored;
    if (!target) {
      added.push({ ...event });
      continue;
    }
    const addsLocation = target.locationNorm === '' && event.locationNorm !== '';
    const addsRemark = target.remark === null && event.remark !== null;
    if (!addsLocation && !addsRemark) continue;
    if (addsLocation) {
      target.location = event.location;
      target.locationNorm = event.locationNorm;
    }
    if (addsRemark) target.remark = event.remark;
    if (stored) {
      const { location, locationNorm, remark } = stored;
      completed.set(stored.id, { location, locationNorm, remark });
    }
  }
  return { added, completed };
}
