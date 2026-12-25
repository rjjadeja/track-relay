import { Inject, Injectable } from '@nestjs/common';
import { hashPassword, verifyPassword } from '../auth/passwords.js';
import type { RawTrackingResult } from '../carriers/adapter.js';
import { SIMULATOR_CODE } from '../carriers/adapters/simulator.adapter.js';
import { addSeconds, Clock } from '../common/clock.js';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { RandomSource } from '../common/random.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Shipment, Tenant } from '../generated/prisma/client.js';
import type { SimulatorScenario } from '../generated/prisma/enums.js';
import { IngestionService } from '../ingestion/ingestion.service.js';
import { TransitStats } from '../insights/transit-stats.service.js';
import { endOf, JourneyReport, planReports } from '../simulator/journey.js';
import { scenarioOf } from '../simulator/scripts.js';
import { JourneyInput, SimulatorService } from '../simulator/simulator.service.js';
import { WorkspacesService } from '../tenants/workspaces.service.js';
import { EndpointsService } from '../webhooks-out/endpoints.service.js';
import { EVENT_TYPES } from '../webhooks-out/outbox.service.js';
import { TestReceiverService } from '../webhooks-out/test-receiver.service.js';

const DAY = 86_400;
const HOUR = 3600;
const HISTORY_FROM_DAYS = 45;
const HISTORY_TO_DAYS = 8;
const STUCK_AGE_DAYS = [6, 9];
/** Deliveries take at most 2.8 days, so these end on different days of the last week. */
const RECENT_FROM_DAYS = 9;
const RECENT_TO_DAYS = 3;
const RECENT_SIZE = 10;
const LIVE_JOURNEYS = 6;
const LIVE_TIME_SCALE = 60;

const LIVE_SCENARIOS: SimulatorScenario[] = [
  'NORMAL_DELIVERY',
  'DELAYED_IN_TRANSIT',
  'TWO_FAILED_ATTEMPTS_THEN_RTO',
  'DUPLICATE_AND_OUT_OF_ORDER',
];

/** Repeated four times: 40 normal, 8 delayed, 8 returned and 4 with duplicates. */
const HISTORY_PATTERN: SimulatorScenario[] = [
  'NORMAL_DELIVERY',
  'NORMAL_DELIVERY',
  'DELAYED_IN_TRANSIT',
  'NORMAL_DELIVERY',
  'NORMAL_DELIVERY',
  'TWO_FAILED_ATTEMPTS_THEN_RTO',
  'NORMAL_DELIVERY',
  'NORMAL_DELIVERY',
  'DUPLICATE_AND_OUT_OF_ORDER',
  'NORMAL_DELIVERY',
  'DELAYED_IN_TRANSIT',
  'NORMAL_DELIVERY',
  'NORMAL_DELIVERY',
  'TWO_FAILED_ATTEMPTS_THEN_RTO',
  'NORMAL_DELIVERY',
];
const HISTORY_SIZE = HISTORY_PATTERN.length * 4;

/** Keeps a shared workspace with simulated shipments ready for visitors. */
@Injectable()
export class DemoService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly workspaces: WorkspacesService,
    private readonly simulator: SimulatorService,
    private readonly ingestion: IngestionService,
    private readonly endpoints: EndpointsService,
    private readonly testReceiver: TestReceiverService,
    private readonly stats: TransitStats,
    private readonly clock: Clock,
    private readonly random: RandomSource,
  ) {}

  /** Creates what is missing. Repeating it changes nothing. */
  async ensure(): Promise<void> {
    if (!this.config.demoMode) return;
    const tenant = await this.ensureAccount();
    await this.seed(tenant.id);
    await this.topUp();
  }

  /** Removes everything that visitors left and seeds again. The login keeps working. */
  async reset(): Promise<void> {
    const tenant = await this.find();
    if (!tenant) return;
    const tenantId = tenant.id;
    const where = { tenantId };
    await this.prisma.withTransaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('demo-reset'))`;
      await tx.webhookDelivery.deleteMany({ where });
      await tx.webhookEvent.deleteMany({ where });
      await tx.webhookEndpoint.deleteMany({ where });
      await tx.testReceiverMessage.deleteMany({ where });
      await tx.shipmentInsight.deleteMany({ where });
      await tx.trackingEvent.deleteMany({ where });
      await tx.rawPayload.deleteMany({ where });
      await tx.shipment.deleteMany({ where });
      await tx.statusMapping.deleteMany({ where });
      await tx.carrierAccount.deleteMany({
        where: { tenantId, carrierCode: { not: SIMULATOR_CODE } },
      });
      await tx.simulatorJourney.deleteMany({ where });
      await tx.apiKey.deleteMany({ where });
      await tx.tenant.update({ where: { id: tenantId }, data: { demoResetAt: this.clock.now() } });
    });
    await this.seed(tenantId);
    await this.topUp();
  }

  /** Makes sure that a visitor finds shipments on the way. */
  async topUp(): Promise<void> {
    const tenant = await this.find();
    if (!tenant) return;
    const now = this.clock.now();
    const running = await this.prisma.simulatorJourney.count({
      where: { tenantId: tenant.id, endsAt: { gt: now } },
    });
    const latest = await this.prisma.simulatorJourney.findFirst({
      where: { tenantId: tenant.id, timeScale: LIVE_TIME_SCALE },
      orderBy: { id: 'desc' },
    });
    let turn = latest ? LIVE_SCENARIOS.indexOf(latest.scenario) + 1 : 0;
    for (let count = running; count < LIVE_JOURNEYS; count += 1, turn += 1) {
      const scenario = LIVE_SCENARIOS[turn % LIVE_SCENARIOS.length]!;
      await this.startLive(tenant.id, scenario, now);
    }
  }

  private async startLive(tenantId: string, scenario: SimulatorScenario, now: Date) {
    const plan = { scenario, seed: 1 + this.random.integer(999_999), timeScale: LIVE_TIME_SCALE };
    const length = endOf({ ...plan, startedAt: now }).getTime() - now.getTime();
    const progress = 0.1 + 0.4 * this.random.fraction();
    await this.prisma.withTransaction((tx) =>
      this.simulator.start(tx, tenantId, {
        ...plan,
        channel: 'BOTH',
        startedAt: new Date(now.getTime() - Math.round(length * progress)),
        reference: `LIVE-${this.random.integer(9999).toString().padStart(4, '0')}`,
      }),
    );
  }

  private find(): Promise<Tenant | null> {
    return this.prisma.tenant.findFirst({ where: { isDemo: true } });
  }

  private async ensureAccount(): Promise<Tenant> {
    const { demoEmail: email, demoPassword: password } = this.config;
    const tenant = await this.find();
    if (!tenant) {
      const account = await this.workspaces.create({
        workspaceName: 'Demo Store',
        name: 'Demo Visitor',
        email,
        password,
        isDemo: true,
      });
      return account.tenant;
    }
    const user = await this.prisma.user.findFirstOrThrow({ where: { tenantId: tenant.id } });
    if (user.email !== email || !(await verifyPassword(user.passwordHash, password))) {
      const passwordHash = await hashPassword(password);
      await this.prisma.user.update({ where: { id: user.id }, data: { email, passwordHash } });
    }
    return tenant;
  }

  private async seed(tenantId: string): Promise<void> {
    const plans = this.historyPlans();
    const existing = new Set(
      (
        await this.prisma.shipment.findMany({
          where: { tenantId, reference: { in: plans.map((plan) => plan.reference) } },
          select: { reference: true },
        })
      ).map((shipment) => shipment.reference),
    );
    const missing = plans.filter((plan) => !existing.has(plan.reference));
    if (missing.length === 0) return;
    for (const plan of missing) {
      const shipment = await this.prisma.withTransaction((tx) =>
        this.simulator.start(tx, tenantId, plan),
      );
      await this.ingestion.ingest(shipment, toResult(shipment, planReports(plan)), {
        source: 'POLL',
        silent: true,
      });
    }
    await this.seedEndpoint(tenantId);
    await this.stats.compute();
  }

  private async seedEndpoint(tenantId: string): Promise<void> {
    const { url } = await this.testReceiver.setMode(tenantId, 'OK');
    if ((await this.endpoints.list(tenantId, { limit: 1 })).data.length > 0) return;
    await this.endpoints.create(
      { kind: 'user', tenantId, isDemo: true, userId: '', role: 'OWNER' },
      { url, description: 'Test receiver of this workspace', events: [...EVENT_TYPES] },
    );
  }

  /** The seeds are fixed, so the history is the same after every reset. */
  private historyPlans(): (JourneyInput & { reference: string })[] {
    const now = this.clock.now();
    const step = (HISTORY_FROM_DAYS - HISTORY_TO_DAYS) / (HISTORY_SIZE - 1);
    const finished = Array.from({ length: HISTORY_SIZE }, (_, index) => ({
      scenario: HISTORY_PATTERN[index % HISTORY_PATTERN.length]!,
      startedAt: addSeconds(now, -(HISTORY_FROM_DAYS - index * step) * DAY),
    }));
    const stuck = STUCK_AGE_DAYS.map((days) => ({
      scenario: 'STUCK_NO_UPDATES' as const,
      startedAt: addSeconds(now, -days * DAY),
    }));
    const recentStep = (RECENT_FROM_DAYS - RECENT_TO_DAYS) / (RECENT_SIZE - 1);
    const recent = Array.from({ length: RECENT_SIZE }, (_, index) => ({
      scenario: 'NORMAL_DELIVERY' as const,
      startedAt: addSeconds(now, -(RECENT_FROM_DAYS - index * recentStep) * DAY),
    }));
    return [...finished, ...stuck, ...recent].map((journey, index) => {
      const number = index + 1;
      return {
        ...journey,
        channel: 'POLL',
        timeScale: 1,
        seed: number,
        trackingNumber: `SIM${scenarioOf(journey.scenario).letter}${number.toString().padStart(10, '0')}`,
        reference: `DEMO-${number.toString().padStart(4, '0')}`,
      };
    });
  }
}

export const DEMO_RESET_SECONDS = 6 * HOUR;

function toResult(shipment: Shipment, reports: JourneyReport[]): RawTrackingResult {
  const { trackingNumber } = shipment;
  const steps = reports.map(({ status, occurredAt, location, note }) => ({
    status,
    occurredAt,
    location,
    note,
  }));
  return {
    trackingNumber,
    found: true,
    events: steps.map((step) => ({
      rawStatus: step.status,
      eventTime: step.occurredAt,
      location: step.location ?? undefined,
      remark: step.note ?? undefined,
    })),
    raw: { trackingNumber, events: steps },
  };
}
