import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { SchedulerModule } from '../scheduler/scheduler.module.js';
import { HealthController } from './health.controller.js';

@Module({ imports: [AiModule, SchedulerModule], controllers: [HealthController] })
export class HealthModule {}
