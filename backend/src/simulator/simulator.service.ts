import { Injectable } from '@nestjs/common';
import { SIMULATOR_CODE } from '../carriers/adapters/simulator.adapter.js';
import { Clock } from '../common/clock.js';
import { newId } from '../common/ids.js';
import { assertQuota } from '../common/quotas.js';
import { RandomSource } from '../common/random.js';
import { PrismaService, Tx } from '../database/prisma.service.js';
import type { SimulatorChannel, SimulatorScenario } from '../generated/prisma/enums.js';
import { RegistrationService } from '../shipments/registration.service.js';
import { ShipmentViews } from '../shipments/shipment-views.service.js';
import { lockTenant } from '../tenants/tenant.lock.js';
import { endOf, planReports } from './journey.js';
import { scenarioOf, SCENARIOS } from './scripts.js';

const MAX_SEED = 2_147_483_647;

export interface JourneyInput {
  scenario: SimulatorScenario;
  channel: SimulatorChannel;
  timeScale: number;
  seed: number;
  startedAt: Date;
  trackingNumber?: string;
  reference?: string;
}

export interface JourneyRequest {
  scenario: SimulatorScenario;
  count: number;
  timeScale: number;
  channel: SimulatorChannel;
  seed?: number;
  reference?: string;
}

@Injectable()
export class SimulatorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registration: RegistrationService,
    private readonly views: ShipmentViews,
    private readonly clock: Clock,
    private readonly random: RandomSource,
  ) {}

  scenarios() {
    return {
      data: SCENARIOS.map(({ code, name, description, journeyHours, finalStatus }) => ({
        code,
        name,
        description,
        journeyHours,
        finalStatus,
      })),
    };
  }

  async create(owner: { tenantId: string; isDemo: boolean }, request: JourneyRequest) {
    const { tenantId, isDemo } = owner;
    const { count, seed: givenSeed, ...options } = request;
    const firstSeed = givenSeed ?? 1 + this.random.integer(MAX_SEED - 1);
    const now = this.clock.now();
    const shipments = await this.prisma.withTransaction(async (tx) => {
      await lockTenant(tx, tenantId);
      const running = await tx.simulatorJourney.count({ where: { tenantId, endsAt: { gt: now } } });
      assertQuota('runningJourneys', running + count, isDemo);
      const registered = await tx.shipment.count({ where: { tenantId } });
      assertQuota('shipments', registered + count, isDemo);
      const created = [];
      for (let index = 0; index < count; index += 1) {
        const seed = firstSeed === 0 ? 0 : 1 + ((firstSeed - 1 + index) % MAX_SEED);
        created.push(await this.start(tx, tenantId, { ...options, seed, startedAt: now }));
      }
      return created;
    });
    return { data: await this.views.of(tenantId, shipments) };
  }

  /** Stores a journey and registers its number, as a shop would do after booking a carrier. */
  async start(tx: Tx, tenantId: string, input: JourneyInput) {
    const { reference, ...journey } = input;
    const trackingNumber = input.trackingNumber ?? this.newNumber(input.scenario);
    await tx.simulatorJourney.create({
      data: {
        ...journey,
        id: newId(),
        tenantId,
        trackingNumber,
        endsAt: endOf(journey),
        nextPushAt: journey.channel === 'POLL' ? null : planReports(journey)[0]!.reportedAt,
      },
    });
    return this.registration.insert(tx, {
      tenantId,
      carrierCode: SIMULATOR_CODE,
      trackingNumber,
      reference,
      timeScale: journey.timeScale,
      createdAt: journey.startedAt,
    });
  }

  private newNumber(scenario: SimulatorScenario): string {
    const digits = this.random.integer(9_999_999_999).toString().padStart(10, '0');
    return `SIM${scenarioOf(scenario).letter}${digits}`;
  }
}
