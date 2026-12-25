import { Inject, Injectable } from '@nestjs/common';
import { SIMULATOR_CODE } from '../carriers/adapters/simulator.adapter.js';
import { CarrierRegistry } from '../carriers/registry.js';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Shipment } from '../generated/prisma/client.js';
import { trackingStateOf } from './tracking-state.js';

/** Turns rows into the shipment of the API, with everything that is derived when read. */
@Injectable()
export class ShipmentViews {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly registry: CarrierRegistry,
  ) {}

  async of(tenantId: string, shipments: Shipment[]) {
    if (shipments.length === 0) return [];
    const [accounts, runtimes, insights] = await Promise.all([
      this.prisma.carrierAccount.findMany({
        where: { tenantId },
        select: { carrierCode: true, status: true },
      }),
      this.prisma.carrierRuntime.findMany({ select: { carrierCode: true, circuit: true } }),
      this.prisma.shipmentInsight.findMany({
        where: { tenantId, state: 'OPEN', shipmentId: { in: shipments.map(({ id }) => id) } },
        select: { shipmentId: true, type: true },
        distinct: ['shipmentId', 'type'],
        orderBy: { type: 'asc' },
      }),
    ]);
    const accountStatus = new Map(accounts.map((row) => [row.carrierCode, row.status]));
    const circuits = new Map(runtimes.map((row) => [row.carrierCode, row.circuit]));
    return shipments.map((shipment) => ({
      id: shipment.id,
      publicId: shipment.publicId,
      publicUrl: `${this.config.publicWebUrl}/t/${shipment.publicId}`,
      carrier: this.registry.refOf(shipment.carrierCode),
      trackingNumber: shipment.trackingNumber,
      reference: shipment.reference,
      title: shipment.title,
      status: shipment.currentStatus,
      statusSequence: shipment.statusSequence,
      statusChangedAt: shipment.statusChangedAt,
      lastEventAt: shipment.lastEventAt,
      lastLocation: shipment.lastLocation,
      trackingState: trackingStateOf({
        status: shipment.currentStatus,
        accountStatus: accountStatus.get(shipment.carrierCode),
        circuit: circuits.get(shipment.carrierCode) ?? 'CLOSED',
        nextPollAt: shipment.nextPollAt,
      }),
      nextPollAt: shipment.nextPollAt,
      lastPolledAt: shipment.lastPolledAt,
      pollFailures: shipment.pollFailures,
      simulated: shipment.carrierCode === SIMULATOR_CODE,
      timeScale: shipment.timeScale,
      openInsights: insights
        .filter((insight) => insight.shipmentId === shipment.id)
        .map((insight) => insight.type),
      createdAt: shipment.createdAt,
    }));
  }

  async one(tenantId: string, shipment: Shipment) {
    return (await this.of(tenantId, [shipment]))[0]!;
  }
}

export type ShipmentView = Awaited<ReturnType<ShipmentViews['one']>>;
