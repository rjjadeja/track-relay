import { Injectable } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { newId } from '../common/ids.js';
import { CanonicalStatus, isTerminal } from '../common/status.js';
import type { Tx } from '../database/prisma.service.js';
import type { Shipment, ShipmentInsight } from '../generated/prisma/client.js';
import { classifyFailure, explainFailure } from './failure-classifier.js';

export interface InsightEvent {
  id: string;
  canonicalStatus: CanonicalStatus;
  rawStatus: string;
  remark: string | null;
  eventTime: Date;
}

export interface FailureDetails {
  remark: string | null;
  attemptNumber: number;
}

/** Keeps the insights of a shipment in step with its events, in the transaction of the caller. */
@Injectable()
export class InsightSync {
  constructor(private readonly clock: Clock) {}

  async sync(
    tx: Tx,
    input: { shipment: Shipment; events: InsightEvent[]; hasNewEvents: boolean },
  ): Promise<void> {
    const { shipment } = input;
    const finished = isTerminal(shipment.currentStatus);
    if (input.hasNewEvents || finished) await this.resolve(tx, shipment.id, 'STUCK');
    await this.syncFailedAttempts(tx, shipment, input.events, finished);
    if (finished) await this.resolve(tx, shipment.id, 'FAILED_DELIVERY');
  }

  /** Every failed attempt has one insight. A re-mapped event loses it. */
  private async syncFailedAttempts(
    tx: Tx,
    shipment: Shipment,
    events: InsightEvent[],
    finished: boolean,
  ): Promise<void> {
    const attempts = events
      .filter((event) => event.canonicalStatus === 'FAILED_ATTEMPT')
      .sort((left, right) => left.eventTime.getTime() - right.eventTime.getTime());
    const existing = await tx.shipmentInsight.findMany({
      where: { shipmentId: shipment.id, type: 'FAILED_DELIVERY' },
    });
    const attemptIds = new Set(attempts.map((event) => event.id));
    const outdated = existing.filter((insight) => !attemptIds.has(insight.anchorEventId));
    if (outdated.length > 0) {
      await tx.shipmentInsight.deleteMany({
        where: { id: { in: outdated.map((insight) => insight.id) } },
      });
    }
    const byEvent = new Map(existing.map((insight) => [insight.anchorEventId, insight]));
    for (const [index, event] of attempts.entries()) {
      const details: FailureDetails = { remark: event.remark, attemptNumber: index + 1 };
      const insight = byEvent.get(event.id);
      if (insight) await this.update(tx, insight, event, details);
      else await this.create(tx, shipment, event, details, finished);
    }
  }

  private async create(
    tx: Tx,
    shipment: Shipment,
    event: InsightEvent,
    details: FailureDetails,
    finished: boolean,
  ): Promise<void> {
    const now = this.clock.now();
    await tx.shipmentInsight.create({
      data: {
        id: newId(),
        tenantId: shipment.tenantId,
        shipmentId: shipment.id,
        type: 'FAILED_DELIVERY',
        anchorEventId: event.id,
        state: finished ? 'RESOLVED' : 'OPEN',
        ...this.classify(event, details),
        detectedAt: now,
        resolvedAt: finished ? now : null,
      },
    });
  }

  private classify(event: InsightEvent, details: FailureDetails) {
    const { category, waitsForModel } = classifyFailure(event.remark, event.rawStatus);
    return {
      details: { ...details },
      category,
      explanation: explainFailure(category, details.attemptNumber),
      explanationSource: category === 'OTHER' ? ('TEMPLATE' as const) : ('RULE' as const),
      aiState: waitsForModel ? ('PENDING' as const) : ('NOT_NEEDED' as const),
      aiNextAttemptAt: waitsForModel ? this.clock.now() : null,
    };
  }

  /**
   * An older attempt that arrives late moves the numbers of the later ones. A remark that arrives
   * late can name the reason, so the attempt is classified again.
   */
  private async update(
    tx: Tx,
    insight: ShipmentInsight,
    event: InsightEvent,
    details: FailureDetails,
  ): Promise<void> {
    const current = insight.details as unknown as FailureDetails;
    if (current.remark !== details.remark) {
      await tx.shipmentInsight.update({
        where: { id: insight.id },
        data: this.classify(event, details),
      });
      return;
    }
    if (current.attemptNumber === details.attemptNumber) return;
    await tx.shipmentInsight.update({
      where: { id: insight.id },
      data: {
        details: { ...details },
        explanation: explainFailure(insight.category ?? 'OTHER', details.attemptNumber),
      },
    });
  }

  private async resolve(tx: Tx, shipmentId: string, type: 'STUCK' | 'FAILED_DELIVERY') {
    await tx.shipmentInsight.updateMany({
      where: { shipmentId, type, state: 'OPEN' },
      data: {
        state: 'RESOLVED',
        resolvedAt: this.clock.now(),
        // The explanation of a silence that is over needs no model any more.
        ...(type === 'STUCK' ? { aiState: 'NOT_NEEDED', aiNextAttemptAt: null } : {}),
      },
    });
  }
}
