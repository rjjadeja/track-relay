import { Injectable } from '@nestjs/common';
import { SIMULATOR_CODE, SIMULATOR_SECRET_FIELD } from '../carriers/adapters/simulator.adapter.js';
import { CarrierAccountsService } from '../carriers/carrier-accounts.service.js';
import { addSeconds, Clock } from '../common/clock.js';
import { newId } from '../common/ids.js';
import { signWebhook } from '../common/webhook-signature.js';
import { PrismaService } from '../database/prisma.service.js';
import type { SimulatorJourney } from '../generated/prisma/client.js';
import { InboundWebhooks } from '../ingestion/inbound-webhooks.service.js';
import { normText } from '../normalisation/text.js';
import { JourneyReport, planReports } from './journey.js';

const LIMIT_PER_PASS = 50;
const LEASE_SECONDS = 60;
const INDIA_OFFSET_MS = 5.5 * 3_600_000;

/** Sends the steps of a journey as signed webhooks, in the way a carrier would. */
@Injectable()
export class SimulatorPusher {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: CarrierAccountsService,
    private readonly inbound: InboundWebhooks,
    private readonly clock: Clock,
  ) {}

  async push(): Promise<void> {
    for (const journey of await this.claim()) await this.pushJourney(journey);
  }

  /** The lease in `next_push_at` repeats the push when this process stops half way. */
  private claim(): Promise<SimulatorJourney[]> {
    const now = this.clock.now();
    return this.prisma.withTransaction(async (tx) => {
      const due = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM simulator_journey WHERE next_push_at <= ${now}::timestamptz
         ORDER BY next_push_at LIMIT ${LIMIT_PER_PASS} FOR UPDATE SKIP LOCKED`;
      const where = { id: { in: due.map(({ id }) => id) } };
      await tx.simulatorJourney.updateMany({
        where,
        data: { nextPushAt: addSeconds(now, LEASE_SECONDS) },
      });
      return tx.simulatorJourney.findMany({ where });
    });
  }

  private async pushJourney(journey: SimulatorJourney): Promise<void> {
    const reports = planReports(journey);
    const now = this.clock.now();
    const due = reports.filter((report) => report.reportedAt <= now);
    const account = await this.prisma.carrierAccount.findUniqueOrThrow({
      where: {
        tenantId_carrierCode: { tenantId: journey.tenantId, carrierCode: SIMULATOR_CODE },
      },
    });
    const key = this.accounts.inboundKeyOf(account);
    const secret = this.accounts.credentialsOf(account)[SIMULATOR_SECRET_FIELD]!;
    for (const report of due.slice(journey.pushedSteps)) {
      const body = Buffer.from(JSON.stringify(toWebhook(journey.trackingNumber, report)));
      const headers = { ...signWebhook([secret], newId(), this.clock.now(), body) };
      await this.inbound.receive(SIMULATOR_CODE, key, headers, body);
    }
    await this.prisma.simulatorJourney.updateMany({
      where: { id: journey.id },
      data: { pushedSteps: due.length, nextPushAt: reports[due.length]?.reportedAt ?? null },
    });
  }
}

/** Spells location and time differently from the poll answer, as real carriers do. */
export function toWebhook(trackingNumber: string, report: JourneyReport) {
  return {
    trackingNumber,
    events: [
      {
        status: report.status,
        occurredAt: report.inUtc ? report.occurredAt.toISOString() : toIndiaTime(report.occurredAt),
        location: report.location === null ? null : normText(report.location),
        note: report.note,
      },
    ],
  };
}

function toIndiaTime(time: Date): string {
  return new Date(time.getTime() + INDIA_OFFSET_MS).toISOString().replace('Z', '+05:30');
}
