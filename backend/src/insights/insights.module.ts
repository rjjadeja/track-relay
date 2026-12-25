import { Module } from '@nestjs/common';
import { CarriersModule } from '../carriers/carriers.module.js';
import { ShipmentViewsModule } from '../shipments/shipment-views.module.js';
import { WebhooksOutModule } from '../webhooks-out/webhooks-out.module.js';
import { InsightSync } from './insight-sync.service.js';
import { InsightsController } from './insights.controller.js';
import { InsightsService } from './insights.service.js';
import { PerformanceService } from './performance.service.js';
import { StuckDetector } from './stuck-detector.service.js';
import { TransitStats } from './transit-stats.service.js';

@Module({
  imports: [CarriersModule, ShipmentViewsModule, WebhooksOutModule],
  controllers: [InsightsController],
  providers: [InsightSync, InsightsService, PerformanceService, StuckDetector, TransitStats],
  exports: [InsightSync, StuckDetector, TransitStats],
})
export class InsightsModule {}
