import { Body, Controller, Delete, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { pageQuery } from '../common/cursor.js';
import { text } from '../common/fields.js';
import { CANONICAL_STATUSES, CanonicalStatus } from '../common/status.js';
import { trackingNumber } from '../common/tracking-number.js';
import { IdParam, parseInput, ValidQuery } from '../common/validation.js';
import { Access, Caller } from '../http/access.js';
import { contextOf, type Principal } from '../http/request-context.js';
import { RegistrationService } from './registration.service.js';
import { ShipmentsService } from './shipments.service.js';

const time = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

const createSchema = z.strictObject({
  trackingNumber,
  carrier: z.string().max(32).optional(),
  reference: text(0, 100).optional(),
  title: text(0, 120).optional(),
});
const batchSchema = z.strictObject({ shipments: z.array(createSchema).min(1).max(100) });
const listSchema = z.object({
  ...pageQuery,
  status: z
    .string()
    .transform((value) => value.split(',') as CanonicalStatus[])
    .pipe(z.array(z.enum(CANONICAL_STATUSES)))
    .optional(),
  carrier: z.string().max(32).optional(),
  q: text(2, 100).optional(),
  insight: z.enum(['STUCK', 'FAILED_DELIVERY']).optional(),
  createdFrom: time.optional(),
  createdTo: time.optional(),
});
const pageSchema = z.object(pageQuery);

@Controller('api/v1/shipments')
export class ShipmentsController {
  constructor(
    private readonly shipments: ShipmentsService,
    private readonly registration: RegistrationService,
  ) {}

  @Access('OPERATOR', 'READ_WRITE')
  @Post()
  async createShipments(
    @Caller() caller: Principal,
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (typeof body === 'object' && body !== null && 'shipments' in body) {
      const { shipments } = parseInput(batchSchema, body);
      response.status(200);
      return this.registration.registerBatch(caller, shipments, contextOf(request).requestId);
    }
    const result = await this.registration.register(caller, parseInput(createSchema, body));
    response.status(result.created ? 201 : 200);
    return result.shipment;
  }

  @Access('VIEWER', 'READ')
  @Get()
  listShipments(
    @Caller() caller: Principal,
    @ValidQuery(listSchema) query: z.output<typeof listSchema>,
  ) {
    return this.shipments.list(caller.tenantId, query);
  }

  @Access('VIEWER', 'READ')
  @Get(':id')
  getShipment(@Caller() caller: Principal, @IdParam() id: string) {
    return this.shipments.get(caller.tenantId, id);
  }

  @Access('OPERATOR', 'READ_WRITE')
  @Delete(':id')
  @HttpCode(204)
  deleteShipment(@Caller() caller: Principal, @IdParam() id: string) {
    return this.shipments.remove(caller.tenantId, id);
  }

  @Access('VIEWER', 'READ')
  @Get(':id/events')
  listShipmentEvents(
    @Caller() caller: Principal,
    @IdParam() id: string,
    @ValidQuery(pageSchema) query: z.output<typeof pageSchema>,
  ) {
    return this.shipments.events(caller.tenantId, id, query);
  }

  @Access('VIEWER', 'READ')
  @Get(':id/events/:eventId/raw')
  getEventRawPayload(
    @Caller() caller: Principal,
    @IdParam() id: string,
    @IdParam('eventId') eventId: string,
  ) {
    return this.shipments.rawPayload(caller.tenantId, id, eventId);
  }

  @Access('OPERATOR', 'READ_WRITE')
  @Post(':id/refresh')
  @HttpCode(202)
  refreshShipment(@Caller() caller: Principal, @IdParam() id: string) {
    return this.shipments.refresh(caller.tenantId, id);
  }
}
