import { Module } from '@nestjs/common';
import { ApiKeysModule } from './api-keys/api-keys.module.js';
import { AuthModule } from './auth/auth.module.js';
import { CarriersModule } from './carriers/carriers.module.js';
import { CommonModule } from './common/common.module.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { IngestionModule } from './ingestion/ingestion.module.js';
import { InsightsModule } from './insights/insights.module.js';
import { NormalisationModule } from './normalisation/normalisation.module.js';
import { PublicModule } from './public/public.module.js';
import { SchedulerModule } from './scheduler/scheduler.module.js';
import { ShipmentsModule } from './shipments/shipments.module.js';
import { SimulatorModule } from './simulator/simulator.module.js';
import { TenantsModule } from './tenants/tenants.module.js';
import { WebhooksOutModule } from './webhooks-out/webhooks-out.module.js';

@Module({
  imports: [
    CommonModule,
    DatabaseModule,
    AuthModule,
    TenantsModule,
    ApiKeysModule,
    CarriersModule,
    NormalisationModule,
    IngestionModule,
    ShipmentsModule,
    WebhooksOutModule,
    InsightsModule,
    SimulatorModule,
    PublicModule,
    SchedulerModule,
    HealthModule,
  ],
})
export class AppModule {}
