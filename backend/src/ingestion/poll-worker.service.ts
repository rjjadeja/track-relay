import { Injectable, OnModuleInit } from '@nestjs/common';
import { CarrierError, RawTrackingResult } from '../carriers/adapter.js';
import { CarrierAccountsService } from '../carriers/carrier-accounts.service.js';
import { CircuitBreaker } from '../carriers/circuit-breaker.service.js';
import { RateBuckets } from '../carriers/rate-buckets.service.js';
import { CarrierRegistry } from '../carriers/registry.js';
import { addSeconds, Clock } from '../common/clock.js';
import { AppLogger } from '../common/logger.js';
import { RandomSource } from '../common/random.js';
import { PrismaService } from '../database/prisma.service.js';
import { PollBatchJob, QueueService } from '../database/queue.service.js';
import type { Shipment } from '../generated/prisma/client.js';
import { IngestionService } from './ingestion.service.js';
import { failureDelaySeconds } from './poll-schedule.js';

const MAX_RETRY_SPREAD_SECONDS = 10;

/** Calls the adapter for one batch and records what the answer means for the next call. */
@Injectable()
export class PollWorker implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly registry: CarrierRegistry,
    private readonly accounts: CarrierAccountsService,
    private readonly buckets: RateBuckets,
    private readonly breaker: CircuitBreaker,
    private readonly ingestion: IngestionService,
    private readonly clock: Clock,
    private readonly random: RandomSource,
    private readonly logger: AppLogger,
  ) {}

  onModuleInit(): void {
    this.queue.handle('poll-batch', (job) => this.poll(job));
  }

  async poll(job: PollBatchJob): Promise<void> {
    const shipments = await this.prisma.shipment.findMany({
      where: { id: { in: job.shipmentIds }, pollLeaseToken: job.leaseToken },
    });
    const account = await this.prisma.carrierAccount.findUnique({ where: { id: job.accountId } });
    if (shipments.length === 0 || account?.status !== 'ACTIVE') {
      await this.release(job.leaseToken);
      return;
    }
    const adapter = this.registry.get(job.carrierCode);
    const bucketKey = this.buckets.keyOf(adapter, account.id);
    const slot = await this.buckets.take(bucketKey, adapter.meta.rateLimit);
    if ('retryAt' in slot) {
      await this.release(job.leaseToken, this.spread(slot.retryAt));
      return;
    }

    let results: RawTrackingResult[];
    try {
      const numbers = shipments.map((shipment) => shipment.trackingNumber);
      results = await adapter.track(numbers, this.accounts.credentialsOf(account));
    } catch (error) {
      await this.handleFailure(job, shipments, bucketKey, error);
      return;
    }
    await this.breaker.recordSuccess(job.carrierCode);
    const byNumber = new Map(results.map((result) => [result.trackingNumber, result]));
    for (const shipment of shipments) {
      const { trackingNumber } = shipment;
      const result = byNumber.get(trackingNumber) ?? {
        trackingNumber,
        found: false,
        events: [],
        raw: null,
      };
      await this.ingestOne(shipment, result, job.leaseToken);
    }
  }

  /** A problem with one shipment does not stop the others of the batch. */
  private async ingestOne(shipment: Shipment, result: RawTrackingResult, leaseToken: string) {
    try {
      await this.ingestion.ingest(shipment, result, { source: 'POLL', leaseToken });
    } catch (error) {
      this.logger.failure('Ingestion failed', error, { shipmentId: shipment.id });
      await this.backOff(shipment, leaseToken);
    }
  }

  private async handleFailure(
    job: PollBatchJob,
    shipments: Shipment[],
    bucketKey: string,
    error: unknown,
  ): Promise<void> {
    if (!(error instanceof CarrierError)) {
      this.logger.failure('Carrier call failed', error, { carrier: job.carrierCode });
    }
    const failure = error instanceof CarrierError ? error : new CarrierError('REJECTED');
    if (failure.kind === 'RATE_LIMITED') {
      const blockedUntil = await this.buckets.block(bucketKey, failure.retryAfterSeconds);
      await this.release(job.leaseToken, this.spread(blockedUntil));
      return;
    }
    if (failure.kind === 'AUTH') {
      await this.accounts.markAuthFailed(job.accountId);
      await this.release(job.leaseToken);
      return;
    }
    if (this.breaker.counts(failure.kind)) {
      await this.breaker.recordFailure(job.carrierCode, failure.kind);
    }
    for (const shipment of shipments) await this.backOff(shipment, job.leaseToken);
  }

  private async backOff(shipment: Shipment, leaseToken: string): Promise<void> {
    const pollFailures = shipment.pollFailures + 1;
    const delay = failureDelaySeconds(pollFailures, shipment.timeScale, this.random.fraction());
    await this.prisma.shipment.updateMany({
      where: { id: shipment.id, pollLeaseToken: leaseToken },
      data: {
        pollFailures,
        nextPollAt: addSeconds(this.clock.now(), delay),
        pollLeaseToken: null,
        pollLeaseUntil: null,
      },
    });
  }

  private async release(leaseToken: string, nextPollAt?: Date): Promise<void> {
    await this.prisma.shipment.updateMany({
      where: { pollLeaseToken: leaseToken },
      data: { pollLeaseToken: null, pollLeaseUntil: null, nextPollAt },
    });
  }

  private spread(time: Date): Date {
    return addSeconds(time, this.random.fraction() * MAX_RETRY_SPREAD_SECONDS);
  }
}
