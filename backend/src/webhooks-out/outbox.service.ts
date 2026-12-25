import { Inject, Injectable } from '@nestjs/common';
import { addSeconds, Clock } from '../common/clock.js';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { newId } from '../common/ids.js';
import type { CanonicalStatus } from '../common/status.js';
import type { Tx } from '../database/prisma.service.js';
import { QueueService } from '../database/queue.service.js';
import type { Shipment, WebhookDelivery } from '../generated/prisma/client.js';

const MAX_NEW_EVENTS = 50;

export type StatusChangeCause = 'TRACKING_UPDATE' | 'MAPPING_CORRECTION';
export const EVENT_TYPES = ['shipment.status_changed', 'shipment.stuck'] as const;

export interface AddedEvent {
  id: string;
  canonicalStatus: CanonicalStatus;
  rawStatus: string;
  location: string | null;
  eventTime: Date;
  arrivalSeq: bigint;
}

export interface StuckDetails {
  id: string;
  silenceSeconds: number;
  thresholdSeconds: number;
  explanation: string;
}

interface NewEvent {
  tenantId: string;
  shipmentId: string | null;
  type: string;
  dedupeKey: string;
  data: object;
}

/**
 * Writes webhook events, their deliveries and the jobs with the transaction of the caller, so
 * that a change is never stored without its webhook.
 */
@Injectable()
export class OutboxService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly queue: QueueService,
    private readonly clock: Clock,
  ) {}

  async statusChanged(
    tx: Tx,
    change: {
      shipment: Shipment;
      previousStatus: CanonicalStatus;
      cause: StatusChangeCause;
      newEvents: AddedEvent[];
    },
  ): Promise<void> {
    const { shipment, previousStatus, cause } = change;
    const newEvents = [...change.newEvents]
      .sort(
        (left, right) =>
          left.eventTime.getTime() - right.eventTime.getTime() ||
          (left.arrivalSeq < right.arrivalSeq ? -1 : 1),
      )
      .slice(-MAX_NEW_EVENTS)
      .map((event) => ({
        id: event.id,
        status: event.canonicalStatus,
        rawStatus: event.rawStatus,
        location: event.location,
        eventTime: event.eventTime,
      }));
    await this.publish(tx, {
      tenantId: shipment.tenantId,
      shipmentId: shipment.id,
      type: 'shipment.status_changed',
      dedupeKey: `status:${shipment.id}:${shipment.statusSequence}`,
      data: { cause, shipment: this.describe(shipment, previousStatus), newEvents },
    });
  }

  async stuck(tx: Tx, shipment: Shipment, insight: StuckDetails): Promise<void> {
    await this.publish(tx, {
      tenantId: shipment.tenantId,
      shipmentId: shipment.id,
      type: 'shipment.stuck',
      dedupeKey: `stuck:${insight.id}`,
      data: { shipment: this.describe(shipment, shipment.currentStatus), insight },
    });
  }

  async test(tx: Tx, tenantId: string, endpointId: string): Promise<WebhookDelivery> {
    const eventId = await this.writeEvent(tx, {
      tenantId,
      shipmentId: null,
      type: 'webhook.test',
      dedupeKey: `test:${newId()}`,
      data: { message: 'This is a test message from Track Relay.' },
    });
    return this.deliver(tx, { tenantId, endpointId, eventId });
  }

  /** Creates a delivery and its first job. */
  async deliver(
    tx: Tx,
    target: { tenantId: string; endpointId: string; eventId: string; replayOf?: string },
  ): Promise<WebhookDelivery> {
    const now = this.clock.now();
    const nextAttemptAt = addSeconds(now, this.config.webhookRetryDelays[0]!);
    const delivery = await tx.webhookDelivery.create({
      data: { id: newId(), ...target, nextAttemptAt, createdAt: now },
    });
    await this.queue.send(
      'webhook-deliver',
      { deliveryId: delivery.id },
      { tx, startAfter: nextAttemptAt > now ? nextAttemptAt : undefined },
    );
    return delivery;
  }

  private async publish(tx: Tx, event: NewEvent): Promise<void> {
    const eventId = await this.writeEvent(tx, event);
    const { tenantId, type } = event;
    const endpoints = await tx.webhookEndpoint.findMany({
      where: { tenantId, active: true, events: { has: type } },
      select: { id: true },
    });
    for (const { id: endpointId } of endpoints) {
      await this.deliver(tx, { tenantId, endpointId, eventId });
    }
  }

  /** The body is stored as text, so every attempt sends and signs the same bytes. */
  private async writeEvent(tx: Tx, { data, ...columns }: NewEvent): Promise<string> {
    const id = newId();
    const createdAt = this.clock.now();
    const body = JSON.stringify({
      id: publicEventId(id),
      type: columns.type,
      timestamp: createdAt,
      data,
    });
    await tx.webhookEvent.create({ data: { id, ...columns, body, createdAt } });
    return id;
  }

  private describe(shipment: Shipment, previousStatus: CanonicalStatus) {
    return {
      id: shipment.id,
      publicId: shipment.publicId,
      publicUrl: `${this.config.publicWebUrl}/t/${shipment.publicId}`,
      carrier: shipment.carrierCode,
      trackingNumber: shipment.trackingNumber,
      reference: shipment.reference,
      status: shipment.currentStatus,
      previousStatus,
      sequence: shipment.statusSequence,
      lastEventAt: shipment.lastEventAt,
    };
  }
}

export function publicEventId(id: string): string {
  return `evt_${id}`;
}
