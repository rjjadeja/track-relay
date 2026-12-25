import { Injectable } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { CanonicalStatus, isTerminal } from '../common/status.js';
import type { Tx } from '../database/prisma.service.js';
import type { Shipment } from '../generated/prisma/client.js';
import { InsightSync } from '../insights/insight-sync.service.js';
import { OutboxService, StatusChangeCause } from '../webhooks-out/outbox.service.js';
import { deriveStatus } from './derive-status.js';

export interface ProjectionOptions {
  cause: StatusChangeCause;
  /** Events that this transaction added. */
  newEventIds: string[];
  /** Seeded history sends no webhooks. */
  silent?: boolean;
}

export interface Projection {
  status: CanonicalStatus;
  lastEventAt: Date | null;
  /** The status was final before and is not any more. */
  reopened: boolean;
}

/**
 * Brings everything that depends on the events of a shipment up to date. The caller holds the
 * lock on the shipment row.
 */
@Injectable()
export class ShipmentProjector {
  constructor(
    private readonly outbox: OutboxService,
    private readonly insights: InsightSync,
    private readonly clock: Clock,
  ) {}

  async project(tx: Tx, shipment: Shipment, options: ProjectionOptions): Promise<Projection> {
    const events = await tx.trackingEvent.findMany({
      where: { shipmentId: shipment.id, tenantId: shipment.tenantId },
      select: {
        id: true,
        canonicalStatus: true,
        rawStatus: true,
        remark: true,
        location: true,
        eventTime: true,
        arrivalSeq: true,
      },
    });
    const derived = deriveStatus(
      events.map((event) => ({ ...event, status: event.canonicalStatus })),
    );
    const changed = derived.status !== shipment.currentStatus;
    const now = this.clock.now();
    const updated = await tx.shipment.update({
      where: { id: shipment.id },
      data: {
        currentStatus: derived.status,
        currentEventId: derived.eventId,
        lastEventAt: derived.lastEventAt,
        lastLocation: derived.lastLocation,
        ...(changed ? { statusSequence: { increment: 1 }, statusChangedAt: now } : {}),
      },
    });
    if (changed && !options.silent) {
      const added = new Set(options.newEventIds);
      await this.outbox.statusChanged(tx, {
        shipment: updated,
        previousStatus: shipment.currentStatus,
        cause: options.cause,
        newEvents: events.filter((event) => added.has(event.id)),
      });
    }
    await this.insights.sync(tx, {
      shipment: updated,
      events,
      hasNewEvents: options.newEventIds.length > 0,
    });
    return {
      status: derived.status,
      lastEventAt: derived.lastEventAt,
      reopened: isTerminal(shipment.currentStatus) && !isTerminal(derived.status),
    };
  }
}
