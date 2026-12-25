import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { pageQuery } from '../common/cursor.js';
import { text } from '../common/fields.js';
import { IdParam, ValidBody, ValidQuery } from '../common/validation.js';
import { Access, Caller } from '../http/access.js';
import type { Principal } from '../http/request-context.js';
import { DeliveriesService } from './deliveries.service.js';
import { EndpointsService } from './endpoints.service.js';
import { EVENT_TYPES } from './outbox.service.js';

const url = text(1, 2048);
const description = text(0, 200);
const events = z
  .array(z.enum(EVENT_TYPES))
  .min(1)
  .refine((values) => new Set(values).size === values.length, 'Every type may appear once.');

const pageSchema = z.object(pageQuery);
const createSchema = z.strictObject({
  url,
  description: description.optional(),
  events: events.default(['shipment.status_changed']),
});
const updateSchema = z
  .strictObject({
    url: url.optional(),
    description: description.nullable().optional(),
    events: events.optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field.');
const deliveriesSchema = z.object({
  ...pageQuery,
  endpointId: z.uuid().optional(),
  shipmentId: z.uuid().optional(),
  status: z.enum(['PENDING', 'IN_PROGRESS', 'RETRYING', 'SUCCEEDED', 'FAILED']).optional(),
});

@Controller('api/v1')
export class WebhooksOutController {
  constructor(
    private readonly endpoints: EndpointsService,
    private readonly deliveries: DeliveriesService,
  ) {}

  @Access('VIEWER', 'READ')
  @Get('webhook-endpoints')
  listWebhookEndpoints(
    @Caller() caller: Principal,
    @ValidQuery(pageSchema) query: z.output<typeof pageSchema>,
  ) {
    return this.endpoints.list(caller.tenantId, query);
  }

  @Access('OPERATOR', 'READ_WRITE')
  @Post('webhook-endpoints')
  createWebhookEndpoint(
    @Caller() caller: Principal,
    @ValidBody(createSchema) body: z.output<typeof createSchema>,
  ) {
    return this.endpoints.create(caller, body);
  }

  @Access('VIEWER', 'READ')
  @Get('webhook-endpoints/:id')
  getWebhookEndpoint(@Caller() caller: Principal, @IdParam() id: string) {
    return this.endpoints.get(caller.tenantId, id);
  }

  @Access('OPERATOR', 'READ_WRITE')
  @Patch('webhook-endpoints/:id')
  updateWebhookEndpoint(
    @Caller() caller: Principal,
    @IdParam() id: string,
    @ValidBody(updateSchema) body: z.output<typeof updateSchema>,
  ) {
    return this.endpoints.update(caller, id, body);
  }

  @Access('OPERATOR', 'READ_WRITE')
  @Delete('webhook-endpoints/:id')
  @HttpCode(204)
  deleteWebhookEndpoint(@Caller() caller: Principal, @IdParam() id: string) {
    return this.endpoints.remove(caller.tenantId, id);
  }

  @Access('OPERATOR', 'READ_WRITE')
  @Post('webhook-endpoints/:id/rotate-secret')
  @HttpCode(200)
  rotateWebhookSecret(@Caller() caller: Principal, @IdParam() id: string) {
    return this.endpoints.rotateSecret(caller.tenantId, id);
  }

  @Access('OPERATOR', 'READ_WRITE')
  @Post('webhook-endpoints/:id/test')
  @HttpCode(202)
  testWebhookEndpoint(@Caller() caller: Principal, @IdParam() id: string) {
    return this.endpoints.sendTest(caller.tenantId, id);
  }

  @Access('VIEWER', 'READ')
  @Get('webhook-deliveries')
  listWebhookDeliveries(
    @Caller() caller: Principal,
    @ValidQuery(deliveriesSchema) query: z.output<typeof deliveriesSchema>,
  ) {
    return this.deliveries.list(caller.tenantId, query);
  }

  @Access('VIEWER', 'READ')
  @Get('webhook-deliveries/:id')
  getWebhookDelivery(@Caller() caller: Principal, @IdParam() id: string) {
    return this.deliveries.get(caller.tenantId, id);
  }

  @Access('OPERATOR', 'READ_WRITE')
  @Post('webhook-deliveries/:id/replay')
  @HttpCode(202)
  replayWebhookDelivery(@Caller() caller: Principal, @IdParam() id: string) {
    return this.deliveries.replay(caller.tenantId, id);
  }
}
