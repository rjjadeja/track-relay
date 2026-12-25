import { Module } from '@nestjs/common';
import { DeliveriesService } from './deliveries.service.js';
import { DeliveryWorker } from './delivery-worker.service.js';
import { EndpointSecrets } from './endpoint-secrets.service.js';
import { EndpointsService } from './endpoints.service.js';
import { OutboxService } from './outbox.service.js';
import { SafeHttpClient } from './safe-http-client.js';
import { TestReceiverController } from './test-receiver.controller.js';
import { TestReceiverService } from './test-receiver.service.js';
import { DnsResolver, WebhookUrlPolicy } from './url-policy.js';
import { WebhooksOutController } from './webhooks-out.controller.js';

@Module({
  controllers: [WebhooksOutController, TestReceiverController],
  providers: [
    OutboxService,
    DnsResolver,
    WebhookUrlPolicy,
    SafeHttpClient,
    EndpointSecrets,
    EndpointsService,
    DeliveriesService,
    DeliveryWorker,
    TestReceiverService,
  ],
  exports: [OutboxService, DeliveryWorker, EndpointsService, TestReceiverService],
})
export class WebhooksOutModule {}
