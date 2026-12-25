import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { setTimeout as delay } from 'node:timers/promises';
import { LlmGateway } from '../ai/llm-gateway.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { QueueService } from '../database/queue.service.js';
import { Public } from '../http/access.js';
import { SchedulerService } from '../scheduler/scheduler.service.js';

const DATABASE_TIMEOUT_MS = 2000;
export const VERSION = '1.0.0';

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly scheduler: SchedulerService,
    private readonly gateway: LlmGateway,
  ) {}

  @Public()
  @Get()
  async getHealth(@Res({ passthrough: true }) response: Response) {
    const database = await this.databaseAnswers();
    const isComplete = this.queue.isStarted && this.scheduler.isOnTime;
    response.status(database ? 200 : 503);
    return {
      status: !database ? 'unavailable' : isComplete ? 'ok' : 'degraded',
      version: VERSION,
      uptimeSeconds: Math.floor(process.uptime()),
      checks: {
        database: database ? 'up' : 'down',
        queue: this.queue.isStarted ? 'up' : 'down',
        scheduler: this.scheduler.isOnTime ? 'up' : 'late',
        ai: this.gateway.mode === 'ENABLED' ? 'enabled' : 'fallback',
      },
    };
  }

  private databaseAnswers(): Promise<boolean> {
    const timeout = delay(DATABASE_TIMEOUT_MS, false, { ref: false });
    const query = this.prisma.$queryRaw`SELECT 1`.then(
      () => true,
      () => false,
    );
    return Promise.race([query, timeout]);
  }
}
