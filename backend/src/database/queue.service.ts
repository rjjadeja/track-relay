import { Inject, Injectable } from '@nestjs/common';
import { fromPrisma, PgBoss, type Queue, type SendOptions } from 'pg-boss';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { AppLogger } from '../common/logger.js';
import type { Tx } from './prisma.service.js';

const POOL_SIZE = 4;
const DAY_SECONDS = 86_400;
const STOP_TIMEOUT_MS = 20_000;

export interface JobData {
  'poll-batch': PollBatchJob;
  'ingest-webhook': { payloadId: string };
  'webhook-deliver': { deliveryId: string };
  'mapping-reapply': { mappingId: string };
}

export interface PollBatchJob {
  carrierCode: string;
  accountId: string;
  shipmentIds: string[];
  leaseToken: string;
}

export type QueueName = keyof JobData;

const QUEUES: Record<QueueName, { concurrency: number; options: Omit<Queue, 'name'> }> = {
  'poll-batch': { concurrency: 3, options: { retryLimit: 0, expireInSeconds: 90 } },
  'ingest-webhook': {
    concurrency: 3,
    options: { retryLimit: 5, retryDelay: 5, retryBackoff: true, expireInSeconds: 60 },
  },
  'webhook-deliver': { concurrency: 5, options: { retryLimit: 0, expireInSeconds: 30 } },
  'mapping-reapply': {
    concurrency: 1,
    options: { retryLimit: 5, retryDelay: 10, retryBackoff: true, expireInSeconds: 600 },
  },
};

export const QUEUE_NAMES = Object.keys(QUEUES) as QueueName[];

type Handler = (data: object) => Promise<void>;

/** Jobs live in the application database, so they can join a transaction of the application. */
@Injectable()
export class QueueService {
  private readonly boss: PgBoss;
  private readonly handlers = new Map<QueueName, Handler>();
  private started = false;
  private opened = false;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly logger: AppLogger,
  ) {
    this.boss = new PgBoss({
      connectionString: config.databaseUrl,
      max: POOL_SIZE,
      schedule: false,
      application_name: 'track-relay-queue',
    });
    this.boss.on('error', (error) => this.logger.failure('Queue error', error));
  }

  get isStarted(): boolean {
    return this.started;
  }

  /** Creates or upgrades the queue schema and the queues. */
  async start(): Promise<void> {
    this.opened = true;
    await this.boss.start();
    for (const name of QUEUE_NAMES) {
      const options = { ...QUEUES[name].options, deleteAfterSeconds: DAY_SECONDS };
      await this.boss.createQueue(name, options);
      await this.boss.updateQueue(name, options);
    }
    this.started = true;
  }

  async stop(): Promise<void> {
    if (!this.opened) return;
    this.opened = false;
    this.started = false;
    await this.boss.stop({ graceful: true, timeout: STOP_TIMEOUT_MS });
  }

  /** With `tx` the job exists only if the transaction commits. */
  async send<Name extends QueueName>(
    name: Name,
    data: JobData[Name],
    options: { tx?: Tx; startAfter?: Date } = {},
  ): Promise<void> {
    const sendOptions: SendOptions = {};
    if (options.tx) sendOptions.db = fromPrisma(options.tx);
    if (options.startAfter) sendOptions.startAfter = options.startAfter;
    await this.boss.send(name, data, sendOptions);
  }

  /** Registers the function that handles the jobs of a queue. */
  handle<Name extends QueueName>(
    name: Name,
    handler: (data: JobData[Name]) => Promise<void>,
  ): void {
    this.handlers.set(name, handler as Handler);
  }

  async startWorkers(): Promise<void> {
    for (const [name, handler] of this.handlers) {
      await this.boss.work<object>(
        name,
        { pollingIntervalSeconds: 1, localConcurrency: QUEUES[name].concurrency, batchSize: 1 },
        async (jobs) => {
          for (const job of jobs) await this.run(name, handler, job.data);
        },
      );
    }
  }

  /** Handles the jobs that are due now and returns how many there were. */
  async drain(name: QueueName): Promise<number> {
    const handler = this.handlers.get(name);
    if (!handler) throw new Error(`No handler for queue ${name}`);
    let count = 0;
    for (;;) {
      const [job] = await this.boss.fetch<object>(name);
      if (!job) return count;
      count += 1;
      try {
        await this.run(name, handler, job.data);
        await this.boss.complete(name, job.id);
      } catch (error) {
        await this.boss.fail(name, job.id, { message: String(error) });
      }
    }
  }

  private async run(name: QueueName, handler: Handler, data: object): Promise<void> {
    try {
      await handler(data);
    } catch (error) {
      this.logger.failure('Job failed', error, { queue: name });
      throw error;
    }
  }
}
