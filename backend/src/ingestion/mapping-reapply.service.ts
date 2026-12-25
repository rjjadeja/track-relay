import { Injectable, OnModuleInit } from '@nestjs/common';
import { addSeconds, Clock } from '../common/clock.js';
import { PrismaService } from '../database/prisma.service.js';
import { QueueService } from '../database/queue.service.js';
import { MappingResolver } from '../normalisation/mapping-resolver.service.js';
import { lockShipment } from './ingestion.service.js';
import { ShipmentProjector } from './shipment-projector.service.js';

const BATCH_SIZE = 50;
const OVERDUE_SECONDS = 60;

/** Applies a changed mapping to past events. It can stop at any point and be repeated. */
@Injectable()
export class MappingReapply implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly mappings: MappingResolver,
    private readonly projector: ShipmentProjector,
    private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.queue.handle('mapping-reapply', ({ mappingId }) => this.reapply(mappingId));
  }

  async reapply(mappingId: string): Promise<void> {
    for (;;) {
      const mapping = await this.prisma.statusMapping.findUnique({ where: { id: mappingId } });
      if (!mapping) return;
      const outdated = await this.prisma.trackingEvent.findMany({
        where: { mappingId, canonicalStatus: { not: mapping.canonicalStatus } },
        distinct: ['shipmentId'],
        select: { shipmentId: true },
        take: BATCH_SIZE,
      });
      if (outdated.length === 0) {
        await this.prisma.statusMapping.updateMany({
          where: { id: mappingId, version: mapping.version },
          data: { appliedVersion: mapping.version },
        });
        return;
      }
      for (const { shipmentId } of outdated) {
        await this.reapplyToShipment(mapping.tenantId, shipmentId, mappingId);
      }
    }
  }

  /** Second line of defence: mappings whose job was lost are queued again. */
  async requeueOverdue(): Promise<void> {
    const before = addSeconds(this.clock.now(), -OVERDUE_SECONDS);
    const overdue = await this.prisma.statusMapping.findMany({
      where: {
        appliedVersion: { lt: this.prisma.statusMapping.fields.version },
        updatedAt: { lt: before },
      },
      take: BATCH_SIZE,
      select: { id: true },
    });
    for (const { id } of overdue) await this.queue.send('mapping-reapply', { mappingId: id });
  }

  private async reapplyToShipment(tenantId: string, shipmentId: string, mappingId: string) {
    await this.prisma.withTransaction(async (tx) => {
      const shipment = await lockShipment(tx, tenantId, shipmentId);
      const status = (await this.mappings.lockStatuses(tx, [mappingId])).get(mappingId);
      if (!shipment || !status) return;
      await tx.trackingEvent.updateMany({
        where: { shipmentId, mappingId },
        data: { canonicalStatus: status },
      });
      const projection = await this.projector.project(tx, shipment, {
        cause: 'MAPPING_CORRECTION',
        newEventIds: [],
      });
      if (projection.reopened) {
        // The next poll computes the regular interval.
        await tx.shipment.update({
          where: { id: shipmentId },
          data: { nextPollAt: this.clock.now(), unchangedPolls: 0 },
        });
      }
    });
  }
}
