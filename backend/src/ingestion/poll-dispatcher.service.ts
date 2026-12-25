import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CircuitBreaker } from '../carriers/circuit-breaker.service.js';
import { CarrierRegistry } from '../carriers/registry.js';
import { addSeconds, Clock } from '../common/clock.js';
import { PrismaService } from '../database/prisma.service.js';
import { QueueService } from '../database/queue.service.js';
import { Prisma } from '../generated/prisma/client.js';

const CLAIM_LIMIT = 200;
const LEASE_SECONDS = 120;

interface DueShipment {
  id: string;
  carrier_code: string;
  account_id: string;
}

/** Finds shipments whose poll is due and hands them to the workers in batches. */
@Injectable()
export class PollDispatcher {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly registry: CarrierRegistry,
    private readonly breaker: CircuitBreaker,
    private readonly clock: Clock,
  ) {}

  async dispatch(): Promise<number> {
    const claimed = await this.claim(CLAIM_LIMIT, Prisma.sql`r.circuit = 'CLOSED'`);
    for (const carrierCode of await this.breaker.claimProbes()) {
      const probes = await this.claim(1, Prisma.sql`r.carrier_code = ${carrierCode}`);
      if (probes === 0) await this.breaker.closeWithoutProbe(carrierCode);
    }
    return claimed;
  }

  /** `SKIP LOCKED` and the lease keep two dispatchers from taking the same shipment. */
  private claim(limit: number, carrierCondition: Prisma.Sql): Promise<number> {
    const now = this.clock.now();
    return this.prisma.withTransaction(async (tx) => {
      const due = await tx.$queryRaw<DueShipment[]>`
        SELECT s.id, s.carrier_code, a.id AS account_id
          FROM shipment s
          JOIN carrier_account a ON a.tenant_id = s.tenant_id
                                AND a.carrier_code = s.carrier_code AND a.status = 'ACTIVE'
          JOIN carrier_runtime r ON r.carrier_code = s.carrier_code
         WHERE s.next_poll_at <= ${now}::timestamptz
           AND (s.poll_lease_until IS NULL OR s.poll_lease_until < ${now}::timestamptz)
           AND ${carrierCondition}
         ORDER BY s.next_poll_at
         LIMIT ${limit}
           FOR UPDATE OF s SKIP LOCKED`;
      for (const batch of this.toBatches(due)) {
        const leaseToken = randomUUID();
        const shipmentIds = batch.map((row) => row.id);
        await tx.shipment.updateMany({
          where: { id: { in: shipmentIds } },
          data: { pollLeaseToken: leaseToken, pollLeaseUntil: addSeconds(now, LEASE_SECONDS) },
        });
        const { carrier_code: carrierCode, account_id: accountId } = batch[0]!;
        await this.queue.send(
          'poll-batch',
          { carrierCode, accountId, shipmentIds, leaseToken },
          { tx },
        );
      }
      return due.length;
    });
  }

  private toBatches(due: DueShipment[]): DueShipment[][] {
    return Object.values(Object.groupBy(due, (row) => row.account_id)).flatMap((rows) => {
      const size = this.registry.find(rows![0]!.carrier_code)?.capabilities.batchSize ?? 1;
      const batches: DueShipment[][] = [];
      for (let start = 0; start < rows!.length; start += size) {
        batches.push(rows!.slice(start, start + size));
      }
      return batches;
    });
  }
}
