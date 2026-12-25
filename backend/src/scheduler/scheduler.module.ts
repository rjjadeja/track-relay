import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { DemoModule } from '../demo/demo.module.js';
import { IngestionModule } from '../ingestion/ingestion.module.js';
import { InsightsModule } from '../insights/insights.module.js';
import { SimulatorModule } from '../simulator/simulator.module.js';
import { WebhooksOutModule } from '../webhooks-out/webhooks-out.module.js';
import { CleanupService } from './cleanup.service.js';
import { Lifecycle } from './lifecycle.service.js';
import { SchedulerService } from './scheduler.service.js';

@Module({
  imports: [
    AiModule,
    DemoModule,
    IngestionModule,
    InsightsModule,
    SimulatorModule,
    WebhooksOutModule,
  ],
  providers: [CleanupService, SchedulerService, Lifecycle],
  exports: [SchedulerService],
})
export class SchedulerModule {}
