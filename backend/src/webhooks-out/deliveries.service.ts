import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { decodeCursor, olderThan, timeAndId, toPage } from '../common/cursor.js';
import { notFound, ProblemException } from '../common/problem.js';
import type { CanonicalStatus } from '../common/status.js';
import { PrismaService } from '../database/prisma.service.js';
import type { WebhookDelivery } from '../generated/prisma/client.js';
import type { DeliveryStatus } from '../generated/prisma/enums.js';
import { OutboxService, publicEventId } from './outbox.service.js';

export interface DeliveryFilters {
  endpointId?: string;
  shipmentId?: string;
  status?: DeliveryStatus;
}

type DeliveryRow = WebhookDelivery & {
  endpoint: { url: string };
  event: {
    type: string;
    shipmentId: string | null;
    body: string;
    shipment: { trackingNumber: string } | null;
  };
};

const DETAILS = {
  endpoint: { select: { url: true } },
  event: {
    select: {
      type: true,
      shipmentId: true,
      body: true,
      shipment: { select: { trackingNumber: true } },
    },
  },
} as const;

@Injectable()
export class DeliveriesService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
  ) {}

  async list(
    tenantId: string,
    { limit, cursor, ...filters }: DeliveryFilters & { limit: number; cursor?: string },
  ) {
    const after = decodeCursor(cursor, { ...filters }, timeAndId);
    const rows = await this.prisma.webhookDelivery.findMany({
      where: {
        tenantId,
        endpointId: filters.endpointId,
        status: filters.status,
        ...(filters.shipmentId ? { event: { shipmentId: filters.shipmentId } } : {}),
        ...olderThan('createdAt', after),
      },
      include: DETAILS,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    return toPage(
      rows,
      limit,
      { ...filters },
      (row) => [row.createdAt.toISOString(), row.id],
      (all) => all.map((row) => this.toView(row)),
    );
  }

  async view(tenantId: string, id: string) {
    const row = await this.prisma.webhookDelivery.findFirst({
      where: { id, tenantId },
      include: DETAILS,
    });
    if (!row) throw notFound('The webhook delivery');
    return this.toView(row);
  }

  async get(tenantId: string, id: string) {
    const row = await this.prisma.webhookDelivery.findFirst({
      where: { id, tenantId },
      include: {
        ...DETAILS,
        attempts: { orderBy: { attempt: 'asc' } },
      },
    });
    if (!row) throw notFound('The webhook delivery');
    return {
      ...this.toView(row),
      requestBody: row.event.body,
      attempts: row.attempts.map(({ deliveryId: _deliveryId, ...attempt }) => attempt),
    };
  }

  /** A new delivery of the same event. The receiver sees the same id and body. */
  async replay(tenantId: string, id: string) {
    const replay = await this.prisma.withTransaction(async (tx) => {
      const original = await tx.webhookDelivery.findFirst({
        where: { id, tenantId },
        include: { endpoint: { select: { active: true } } },
      });
      if (!original) throw notFound('The webhook delivery');
      if (original.status !== 'SUCCEEDED' && original.status !== 'FAILED') {
        throw new ProblemException('delivery-in-flight', 'The delivery is not finished yet.');
      }
      assertActive(original.endpoint);
      const { endpointId, eventId } = original;
      return this.outbox.deliver(tx, { tenantId, endpointId, eventId, replayOf: id });
    });
    return this.view(tenantId, replay.id);
  }

  private toView(row: DeliveryRow) {
    return {
      id: row.id,
      endpointId: row.endpointId,
      endpointUrl: row.endpoint.url,
      eventId: publicEventId(row.eventId),
      eventType: row.event.type,
      shipmentId: row.event.shipmentId,
      trackingNumber: row.event.shipment?.trackingNumber ?? null,
      eventStatus: statusIn(row.event.body),
      status: row.status,
      attemptCount: row.attemptCount,
      maxAttempts: this.config.webhookRetryDelays.length,
      responseCode: row.responseCode,
      lastError: row.lastError,
      nextAttemptAt: row.nextAttemptAt,
      replayOf: row.replayOf,
      createdAt: row.createdAt,
      completedAt: row.completedAt,
    };
  }
}

/** The shipment status that the message carries. A test message has none. */
function statusIn(body: string): CanonicalStatus | null {
  const { data } = JSON.parse(body) as { data: { shipment?: { status: CanonicalStatus } } };
  return data.shipment?.status ?? null;
}

export function assertActive(endpoint: { active: boolean }): void {
  if (!endpoint.active) {
    throw new ProblemException('endpoint-inactive', 'Activate the endpoint first.');
  }
}
