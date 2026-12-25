import { Inject, Injectable } from '@nestjs/common';
import { AiSweep } from '../ai/ai-sweep.service.js';
import { addSeconds, Clock } from '../common/clock.js';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { AppLogger } from '../common/logger.js';
import { PrismaService } from '../database/prisma.service.js';
import { DEMO_RESET_SECONDS, DemoService } from '../demo/demo.service.js';
import { InboundWebhooks } from '../ingestion/inbound-webhooks.service.js';
import { MappingReapply } from '../ingestion/mapping-reapply.service.js';
import { PollDispatcher } from '../ingestion/poll-dispatcher.service.js';
import { StuckDetector } from '../insights/stuck-detector.service.js';
import { TransitStats } from '../insights/transit-stats.service.js';
import { SimulatorPusher } from '../simulator/pusher.service.js';
import { DeliveryWorker } from '../webhooks-out/delivery-worker.service.js';
import { CleanupService } from './cleanup.service.js';

const LOOP_MS = 5000;
const LATE_MS = 60_000;

interface Task {
  seconds: number;
  run: () => Promise<unknown>;
  /** The first run is one interval after the first start and not at once. */
  startsLater?: boolean;
}

/** Finds due work. The due times are rows, so a process that slept catches up once. */
@Injectable()
export class SchedulerService {
  private readonly tasks: Map<string, Task>;
  private readonly running = new Map<string, Promise<void>>();
  private timer: NodeJS.Timeout | undefined;
  private pass: Promise<unknown> = Promise.resolve();
  private lastPassAt: Date | undefined;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
    polls: PollDispatcher,
    pusher: SimulatorPusher,
    ai: AiSweep,
    deliveries: DeliveryWorker,
    stuck: StuckDetector,
    inbound: InboundWebhooks,
    mappings: MappingReapply,
    stats: TransitStats,
    cleanup: CleanupService,
    demo: DemoService,
  ) {
    const demoTasks: [string, Task][] = [
      ['demo-top-up', { seconds: 60, run: () => demo.topUp() }],
      ['demo-reset', { seconds: DEMO_RESET_SECONDS, run: () => demo.reset(), startsLater: true }],
    ];
    this.tasks = new Map<string, Task>([
      ['poll-dispatch', { seconds: 5, run: () => polls.dispatch() }],
      ['simulator-push', { seconds: 5, run: () => pusher.push() }],
      ['ai-sweep', { seconds: 15, run: () => ai.run() }],
      ['delivery-sweep', { seconds: 30, run: () => deliveries.sweep() }],
      ['stuck-scan', { seconds: 30, run: () => stuck.scan() }],
      ['payload-sweep', { seconds: 60, run: () => inbound.requeueOverdue() }],
      ['mapping-sweep', { seconds: 60, run: () => mappings.requeueOverdue() }],
      ['transit-stats', { seconds: 3600, run: () => stats.compute() }],
      ['cleanup', { seconds: 86_400, run: () => cleanup.run() }],
      ...(config.demoMode ? demoTasks : []),
    ]);
  }

  /** The loop ran within the last minute. */
  get isOnTime(): boolean {
    return (
      this.lastPassAt !== undefined &&
      this.clock.now().getTime() - this.lastPassAt.getTime() < LATE_MS
    );
  }

  async prepare(): Promise<void> {
    const now = this.clock.now();
    await this.prisma.scheduledTask.createMany({
      data: [...this.tasks].map(([name, task]) => ({
        name,
        nextRunAt: task.startsLater ? addSeconds(now, task.seconds) : now,
      })),
      skipDuplicates: true,
    });
  }

  start(): void {
    const loop = () => {
      this.pass = this.startDueTasks()
        .catch((error: unknown) => this.logger.failure('Scheduler pass failed', error))
        .finally(() => {
          if (this.timer) this.timer = setTimeout(loop, LOOP_MS);
        });
    };
    this.timer = setTimeout(loop, 0);
  }

  /** Stops the loop and waits for the tasks that are running. */
  async stop(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    await this.pass;
    await Promise.all(this.running.values());
  }

  /** Claims due tasks and runs them. A slow task delays neither the others nor the next pass. */
  async startDueTasks(): Promise<string[]> {
    const idle = [...this.tasks].filter(([name]) => !this.running.has(name));
    const names = idle.map(([name]) => name);
    const seconds = idle.map(([, task]) => task.seconds);
    const now = this.clock.now();
    const due = await this.prisma.$queryRaw<{ name: string }[]>`
      UPDATE scheduled_task t
         SET next_run_at = ${now}::timestamptz + make_interval(secs => i.seconds),
             last_run_at = ${now}::timestamptz
        FROM unnest(${names}::text[], ${seconds}::int[]) AS i(name, seconds)
       WHERE t.name = i.name AND t.next_run_at <= ${now}::timestamptz
      RETURNING t.name`;
    for (const { name } of due) {
      const run = this.runTask(name)
        .catch((error: unknown) => this.logger.failure('Task failed', error, { task: name }))
        .finally(() => this.running.delete(name));
      this.running.set(name, run);
    }
    this.lastPassAt = now;
    return due.map(({ name }) => name);
  }

  /** Runs one task now and records how it ended. */
  async runTask(name: string): Promise<void> {
    const task = this.tasks.get(name);
    if (!task) throw new Error(`There is no task ${name}.`);
    let lastError: string | null = null;
    try {
      await task.run();
    } catch (error) {
      lastError = String(error).slice(0, 300);
      throw error;
    } finally {
      await this.prisma.scheduledTask.updateMany({ where: { name }, data: { lastError } });
    }
  }
}
