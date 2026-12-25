import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { addSeconds, Clock } from '../common/clock.js';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { RandomSource } from '../common/random.js';
import { signWebhook } from '../common/webhook-signature.js';
import { PrismaService } from '../database/prisma.service.js';
import { QueueService } from '../database/queue.service.js';
import type { WebhookEndpoint, WebhookEvent } from '../generated/prisma/client.js';
import { EndpointSecrets } from './endpoint-secrets.service.js';
import { publicEventId } from './outbox.service.js';
import { SafeHttpClient, SendError, SendResult } from './safe-http-client.js';

const LEASE_SECONDS = 30;
const CLOCK_TOLERANCE_SECONDS = 2;
const LONGEST_RETRY_AFTER = 3600;
const OVERDUE_SECONDS = 60;
const SWEEP_LIMIT = 200;
const GONE = 410;
const FINAL_ERRORS: AttemptError[] = ['BLOCKED_ADDRESS', 'ENDPOINT_INACTIVE'];

type AttemptError = SendError | 'ENDPOINT_INACTIVE' | 'WORKER_LOST';

interface AttemptResult extends Omit<SendResult, 'error'> {
  error?: AttemptError;
}

interface ClaimedDelivery {
  id: string;
  attempt: number;
  startedAt: Date;
  endpoint: WebhookEndpoint;
  event: WebhookEvent;
}

@Injectable()
export class DeliveryWorker implements OnModuleInit {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly client: SafeHttpClient,
    private readonly secrets: EndpointSecrets,
    private readonly clock: Clock,
    private readonly random: RandomSource,
  ) {}

  onModuleInit(): void {
    this.queue.handle('webhook-deliver', ({ deliveryId }) => this.deliver(deliveryId));
  }

  async deliver(deliveryId: string): Promise<void> {
    const claimed = await this.claim(deliveryId);
    if (!claimed) return;
    const result: AttemptResult = claimed.endpoint.active
      ? await this.send(claimed)
      : { error: 'ENDPOINT_INACTIVE' };
    await this.record(claimed.id, claimed.attempt, result);
  }

  /** Closes attempts whose worker died and queues deliveries whose job was lost. */
  async sweep(): Promise<void> {
    const now = this.clock.now();
    const lost = await this.prisma.webhookDelivery.findMany({
      where: { status: 'IN_PROGRESS', leaseUntil: { lt: now } },
      select: { id: true, attemptCount: true },
      take: SWEEP_LIMIT,
    });
    for (const { id, attemptCount } of lost) {
      await this.record(id, attemptCount, { error: 'WORKER_LOST' });
    }
    const overdue = await this.prisma.webhookDelivery.findMany({
      where: {
        status: { in: ['PENDING', 'RETRYING'] },
        nextAttemptAt: { lt: addSeconds(now, -OVERDUE_SECONDS) },
      },
      orderBy: { nextAttemptAt: 'asc' },
      select: { id: true },
      take: SWEEP_LIMIT,
    });
    for (const { id } of overdue) await this.queue.send('webhook-deliver', { deliveryId: id });
  }

  private claim(deliveryId: string): Promise<ClaimedDelivery | undefined> {
    const now = this.clock.now();
    return this.prisma.withTransaction(async (tx) => {
      const { count } = await tx.webhookDelivery.updateMany({
        where: {
          id: deliveryId,
          status: { in: ['PENDING', 'RETRYING'] },
          nextAttemptAt: { lte: addSeconds(now, CLOCK_TOLERANCE_SECONDS) },
        },
        data: {
          status: 'IN_PROGRESS',
          attemptCount: { increment: 1 },
          leaseUntil: addSeconds(now, LEASE_SECONDS),
        },
      });
      if (count === 0) return undefined;
      const delivery = await tx.webhookDelivery.findUniqueOrThrow({
        where: { id: deliveryId },
        include: { endpoint: true, event: true },
      });
      const { attemptCount: attempt, endpoint, event } = delivery;
      await tx.webhookAttempt.create({ data: { deliveryId, attempt, startedAt: now } });
      return { id: deliveryId, attempt, startedAt: now, endpoint, event };
    });
  }

  private send({ endpoint, event }: ClaimedDelivery): Promise<SendResult> {
    const signed = signWebhook(
      this.secrets.valid(endpoint),
      publicEventId(event.id),
      this.clock.now(),
      event.body,
    );
    const headers = {
      ...signed,
      'content-type': 'application/json',
      'user-agent': 'TrackRelay-Webhooks/1.0',
    };
    return this.client.post(endpoint.url, headers, event.body);
  }

  /** Does nothing when the attempt was closed by somebody else in the meantime. */
  private async record(id: string, attempt: number, result: AttemptResult): Promise<void> {
    const now = this.clock.now();
    const retryAt = this.retryTime(attempt, result, now);
    await this.prisma.withTransaction(async (tx) => {
      const { count } = await tx.webhookDelivery.updateMany({
        where: { id, status: 'IN_PROGRESS', attemptCount: attempt },
        data: {
          status: retryAt ? 'RETRYING' : result.error ? 'FAILED' : 'SUCCEEDED',
          responseCode: result.responseCode ?? null,
          lastError: result.error ?? null,
          nextAttemptAt: retryAt ?? null,
          leaseUntil: null,
          completedAt: retryAt ? null : now,
        },
      });
      if (count === 0) return;
      const { startedAt } = await tx.webhookAttempt.findUniqueOrThrow({
        where: { deliveryId_attempt: { deliveryId: id, attempt } },
      });
      await tx.webhookAttempt.update({
        where: { deliveryId_attempt: { deliveryId: id, attempt } },
        data: {
          durationMs: result.error === 'WORKER_LOST' ? null : now.getTime() - startedAt.getTime(),
          responseCode: result.responseCode ?? null,
          error: result.error ?? null,
          responseExcerpt: result.excerpt ?? null,
        },
      });
      if (retryAt) {
        await this.queue.send('webhook-deliver', { deliveryId: id }, { tx, startAfter: retryAt });
      }
      if (result.responseCode === GONE) {
        await tx.webhookEndpoint.updateMany({
          where: { deliveries: { some: { id } }, active: true },
          data: { active: false, disabledReason: 'GONE' },
        });
      }
    });
  }

  private retryTime(attempt: number, result: AttemptResult, now: Date): Date | undefined {
    const delay = this.config.webhookRetryDelays[attempt];
    const isFinal =
      result.error === undefined ||
      FINAL_ERRORS.includes(result.error) ||
      result.responseCode === GONE;
    if (isFinal || delay === undefined) return undefined;
    const requested = Math.min(result.retryAfterSeconds ?? 0, LONGEST_RETRY_AFTER);
    return addSeconds(now, Math.max(delay * (1 + 0.1 * this.random.fraction()), requested));
  }
}
