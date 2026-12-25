import { Module } from '@nestjs/common';
import { IngestionModule } from '../ingestion/ingestion.module.js';
import { InsightsModule } from '../insights/insights.module.js';
import { SimulatorModule } from '../simulator/simulator.module.js';
import { TenantsModule } from '../tenants/tenants.module.js';
import { WebhooksOutModule } from '../webhooks-out/webhooks-out.module.js';
import { DemoService } from './demo.service.js';

@Module({
  imports: [TenantsModule, SimulatorModule, IngestionModule, InsightsModule, WebhooksOutModule],
  providers: [DemoService],
  exports: [DemoService],
})
export class DemoModule {}
