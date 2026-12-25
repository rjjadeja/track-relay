import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { AiSweep } from '../ai/ai-sweep.service.js';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { QueueService } from '../database/queue.service.js';
import { DemoService } from '../demo/demo.service.js';
import { SchedulerService } from './scheduler.service.js';

/** Starts and stops the background work in the right order. */
@Injectable()
export class Lifecycle implements OnApplicationBootstrap, BeforeApplicationShutdown {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly queue: QueueService,
    private readonly scheduler: SchedulerService,
    private readonly demo: DemoService,
    private readonly ai: AiSweep,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.start();
    await this.scheduler.prepare();
    await this.demo.ensure();
    await this.ai.makeAllDue();
    if (!this.config.schedulerEnabled) return;
    await this.queue.startWorkers();
    this.scheduler.start();
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.scheduler.stop();
    await this.queue.stop();
  }
}
