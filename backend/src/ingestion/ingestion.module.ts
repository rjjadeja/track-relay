import { Module } from '@nestjs/common';
import { CarriersModule } from '../carriers/carriers.module.js';
import { InsightsModule } from '../insights/insights.module.js';
import { NormalisationModule } from '../normalisation/normalisation.module.js';
import { WebhooksOutModule } from '../webhooks-out/webhooks-out.module.js';
import { HooksController } from './hooks.controller.js';
import { InboundWebhooks } from './inbound-webhooks.service.js';
import { IngestionService } from './ingestion.service.js';
import { MappingReapply } from './mapping-reapply.service.js';
import { PollDispatcher } from './poll-dispatcher.service.js';
import { PollWorker } from './poll-worker.service.js';
import { ShipmentProjector } from './shipment-projector.service.js';

@Module({
  imports: [CarriersModule, NormalisationModule, WebhooksOutModule, InsightsModule],
  controllers: [HooksController],
  providers: [
    IngestionService,
    ShipmentProjector,
    PollDispatcher,
    PollWorker,
    InboundWebhooks,
    MappingReapply,
  ],
  exports: [IngestionService, PollDispatcher, InboundWebhooks, MappingReapply],
})
export class IngestionModule {}
