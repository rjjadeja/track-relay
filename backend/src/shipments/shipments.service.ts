import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { CarrierRegistry } from '../carriers/registry.js';
import { Clock } from '../common/clock.js';
import { dateKey, decodeCursor, olderThan, timeAndId, toPage } from '../common/cursor.js';
import { notFound, ProblemException } from '../common/problem.js';
import type { CanonicalStatus } from '../common/status.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma, Shipment } from '../generated/prisma/client.js';
import type { InsightType } from '../generated/prisma/enums.js';
import { lockShipment } from '../ingestion/ingestion.service.js';
import { toInsightView } from '../insights/insight-view.js';
import { ShipmentViews } from './shipment-views.service.js';

const DETAIL_EVENTS = 50;
const REFRESH_COOLDOWN_MS = 15_000;

const eventKey = z.tuple([
  dateKey,
  z
    .string()
    .regex(/^\d{1,18}$/)
    .transform(BigInt),
]);

export interface ShipmentFilters {
  status?: CanonicalStatus[];
  carrier?: string;
  q?: string;
  insight?: InsightType;
  createdFrom?: Date;
  createdTo?: Date;
}

const EVENT_DETAILS = {
  mapping: { select: { id: true, source: true, confidence: true, reviewed: true } },
} as const;

type EventRow = Prisma.TrackingEventGetPayload<{ include: typeof EVENT_DETAILS }>;

@Injectable()
export class ShipmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: CarrierRegistry,
    private readonly views: ShipmentViews,
    private readonly clock: Clock,
  ) {}

  async list(
    tenantId: string,
    { limit, cursor, ...filters }: ShipmentFilters & { limit: number; cursor?: string },
  ) {
    const cursorFilters = { ...filters, status: filters.status?.toSorted() };
    const after = decodeCursor(cursor, cursorFilters, timeAndId);
    const rows = await this.prisma.shipment.findMany({
      where: {
        tenantId,
        currentStatus: filters.status ? { in: filters.status } : undefined,
        carrierCode: filters.carrier,
        createdAt: { gte: filters.createdFrom, lt: filters.createdTo },
        ...(filters.insight
          ? { insights: { some: { type: filters.insight, state: 'OPEN' } } }
          : {}),
        AND: [searchCondition(filters.q), olderThan('createdAt', after)],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const views = await this.views.of(tenantId, rows);
    return toPage(
      rows,
      limit,
      cursorFilters,
      (row) => [row.createdAt.toISOString(), row.id],
      (visible) => views.slice(0, visible.length),
    );
  }

  async get(tenantId: string, id: string) {
    const shipment = await this.find(tenantId, id);
    const [view, events, eventCount, insights] = await Promise.all([
      this.views.one(tenantId, shipment),
      this.prisma.trackingEvent.findMany({
        where: { shipmentId: id, tenantId },
        include: EVENT_DETAILS,
        orderBy: [{ eventTime: 'desc' }, { arrivalSeq: 'desc' }],
        take: DETAIL_EVENTS,
      }),
      this.prisma.trackingEvent.count({ where: { shipmentId: id, tenantId } }),
      this.prisma.shipmentInsight.findMany({
        where: { shipmentId: id, tenantId },
        orderBy: [{ detectedAt: 'desc' }, { id: 'desc' }],
      }),
    ]);
    return {
      ...view,
      events: events.map(toEventView),
      eventCount,
      insights: insights.map(toInsightView),
    };
  }

  async events(tenantId: string, id: string, query: { limit: number; cursor?: string }) {
    await this.find(tenantId, id);
    const filters = { shipment: id };
    const after = decodeCursor(query.cursor, filters, eventKey);
    const rows = await this.prisma.trackingEvent.findMany({
      where: {
        shipmentId: id,
        tenantId,
        ...(after
          ? {
              OR: [
                { eventTime: { lt: after[0] } },
                { eventTime: after[0], arrivalSeq: { lt: after[1] } },
              ],
            }
          : {}),
      },
      include: EVENT_DETAILS,
      orderBy: [{ eventTime: 'desc' }, { arrivalSeq: 'desc' }],
      take: query.limit + 1,
    });
    return toPage(
      rows,
      query.limit,
      filters,
      (row) => [row.eventTime.toISOString(), row.arrivalSeq.toString()],
      (visible) => visible.map(toEventView),
    );
  }

  async rawPayload(tenantId: string, id: string, eventId: string) {
    const event = await this.prisma.trackingEvent.findFirst({
      where: { id: eventId, shipmentId: id, tenantId },
      include: { rawPayload: true },
    });
    if (!event?.rawPayload) throw notFound('The payload');
    const { source, receivedAt, payload } = event.rawPayload;
    return { eventId, source, receivedAt, payload };
  }

  async remove(tenantId: string, id: string): Promise<void> {
    const { count } = await this.prisma.shipment.deleteMany({ where: { id, tenantId } });
    if (count === 0) throw notFound('The shipment');
  }

  /** Makes the shipment due now, also when it is finished or was silent for long. */
  async refresh(tenantId: string, id: string) {
    const refreshed = await this.prisma.withTransaction(async (tx) => {
      const shipment = await lockShipment(tx, tenantId, id);
      if (!shipment) throw notFound('The shipment');
      const account = await tx.carrierAccount.findUnique({
        where: { tenantId_carrierCode: { tenantId, carrierCode: shipment.carrierCode } },
      });
      const { polling } = this.registry.get(shipment.carrierCode).capabilities;
      if (account?.status !== 'ACTIVE' || !polling) {
        throw new ProblemException('carrier-not-configured', 'The carrier cannot be polled now.');
      }
      const now = this.clock.now();
      const last = shipment.refreshRequestedAt?.getTime() ?? -Infinity;
      const waitMs = last + REFRESH_COOLDOWN_MS - now.getTime();
      if (waitMs > 0) {
        throw new ProblemException(
          'refresh-cooldown',
          'A shipment can be refreshed once every 15 seconds.',
          {},
          Math.ceil(waitMs / 1000),
        );
      }
      return tx.shipment.update({
        where: { id },
        data: { nextPollAt: now, refreshRequestedAt: now },
      });
    });
    return this.views.one(tenantId, refreshed);
  }

  private async find(tenantId: string, id: string): Promise<Shipment> {
    const shipment = await this.prisma.shipment.findFirst({ where: { id, tenantId } });
    if (!shipment) throw notFound('The shipment');
    return shipment;
  }
}

/** Prefix of the tracking number, or an exact reference. */
function searchCondition(q: string | undefined): Prisma.ShipmentWhereInput {
  if (q === undefined) return {};
  const prefix = q.replace(/\s+/g, '').toUpperCase();
  const conditions: Prisma.ShipmentWhereInput[] = [{ reference: q }];
  // Other characters cannot occur in a number and would act as wildcards.
  if (/^[A-Z0-9-]+$/.test(prefix)) conditions.push({ trackingNumber: { startsWith: prefix } });
  return { OR: conditions };
}

function toEventView(event: EventRow) {
  return {
    id: event.id,
    status: event.canonicalStatus,
    rawStatus: event.rawStatus,
    remark: event.remark,
    location: event.location,
    eventTime: event.eventTime,
    receivedAt: event.receivedAt,
    source: event.source,
    mapping: { ...event.mapping, confidence: event.mapping.confidence.toNumber() },
  };
}
