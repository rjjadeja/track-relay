import { Injectable } from '@nestjs/common';
import { CarriersService } from '../carriers/carriers.service.js';
import { CarrierRegistry } from '../carriers/registry.js';
import { Clock } from '../common/clock.js';
import { newId } from '../common/ids.js';
import { ProblemException } from '../common/problem.js';
import { assertQuota } from '../common/quotas.js';
import { RandomSource } from '../common/random.js';
import { PrismaService, Tx } from '../database/prisma.service.js';
import type { Shipment } from '../generated/prisma/client.js';
import { lockTenant } from '../tenants/tenant.lock.js';
import { ShipmentViews } from './shipment-views.service.js';

export interface ShipmentInput {
  trackingNumber: string;
  carrier?: string;
  reference?: string;
  title?: string;
}

export interface NewShipment {
  tenantId: string;
  carrierCode: string;
  trackingNumber: string;
  reference?: string | null;
  title?: string | null;
  timeScale?: number;
  createdAt?: Date;
}

interface Owner {
  tenantId: string;
  isDemo: boolean;
}

@Injectable()
export class RegistrationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: CarrierRegistry,
    private readonly carriers: CarriersService,
    private readonly views: ShipmentViews,
    private readonly clock: Clock,
    private readonly random: RandomSource,
  ) {}

  async register(owner: Owner, input: ShipmentInput) {
    const configured = await this.carriers.configuredCodes(owner.tenantId);
    const { created, shipment } = await this.store(owner, input, configured);
    return { created, shipment: await this.views.one(owner.tenantId, shipment) };
  }

  /** One bad item does not affect the others. */
  async registerBatch(owner: Owner, inputs: ShipmentInput[], requestId: string) {
    const configured = await this.carriers.configuredCodes(owner.tenantId);
    const outcomes: ({ created: boolean; shipment: Shipment } | ProblemException)[] = [];
    for (const input of inputs) {
      try {
        outcomes.push(await this.store(owner, input, configured));
      } catch (error) {
        if (!(error instanceof ProblemException)) throw error;
        outcomes.push(error);
      }
    }
    const stored = outcomes.flatMap((outcome) =>
      outcome instanceof ProblemException ? [] : [outcome],
    );
    const views = await this.views.of(
      owner.tenantId,
      stored.map((outcome) => outcome.shipment),
    );
    const results = outcomes.map((outcome, index) =>
      outcome instanceof ProblemException
        ? { index, outcome: 'ERROR' as const, error: outcome.toDocument(requestId) }
        : {
            index,
            outcome: outcome.created ? ('CREATED' as const) : ('EXISTING' as const),
            shipment: views[stored.indexOf(outcome)],
          },
    );
    const count = (outcome: string) => results.filter((item) => item.outcome === outcome).length;
    return {
      results,
      summary: { created: count('CREATED'), existing: count('EXISTING'), failed: count('ERROR') },
    };
  }

  /** Inserts a shipment that is due for its first poll. */
  insert(tx: Tx, input: NewShipment): Promise<Shipment> {
    const now = this.clock.now();
    return tx.shipment.create({
      data: {
        ...input,
        id: newId(),
        publicId: this.random.bytes(16).toString('base64url'),
        nextPollAt: now,
        createdAt: input.createdAt ?? now,
      },
    });
  }

  /** The lock makes two requests for the same number wait for each other. */
  private async store(owner: Owner, input: ShipmentInput, configured: Set<string>) {
    const { trackingNumber, reference, title } = input;
    const carrierCode = this.chooseCarrier(input, configured);
    const { tenantId, isDemo } = owner;
    return this.prisma.withTransaction(async (tx) => {
      await lockTenant(tx, tenantId);
      const existing = await tx.shipment.findUnique({
        where: {
          tenantId_carrierCode_trackingNumber: { tenantId, carrierCode, trackingNumber },
        },
      });
      if (existing) return { created: false, shipment: existing };
      assertQuota('shipments', (await tx.shipment.count({ where: { tenantId } })) + 1, isDemo);
      const shipment = await this.insert(tx, {
        tenantId,
        carrierCode,
        trackingNumber,
        reference,
        title,
      });
      return { created: true, shipment };
    });
  }

  private chooseCarrier(input: ShipmentInput, configured: Set<string>): string {
    if (input.carrier === undefined) return this.detectCarrier(input.trackingNumber, configured);
    const adapter = this.registry.find(input.carrier);
    if (!adapter) {
      throw new ProblemException('unknown-carrier', 'There is no carrier with this code.');
    }
    if (!configured.has(adapter.code)) {
      throw new ProblemException(
        'carrier-not-configured',
        `${adapter.meta.name} is not configured in this workspace.`,
      );
    }
    return adapter.code;
  }

  private detectCarrier(trackingNumber: string, configured: Set<string>): string {
    const { selected, candidates } = this.carriers.rank(trackingNumber, configured);
    if (selected) return selected.code;
    throw new ProblemException(
      'carrier-undetermined',
      'The carrier could not be detected. Send it with the request.',
      { candidates },
    );
  }
}
