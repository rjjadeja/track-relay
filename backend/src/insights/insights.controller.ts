import { Controller, Get } from '@nestjs/common';
import { z } from 'zod';
import { pageQuery } from '../common/cursor.js';
import { ValidQuery } from '../common/validation.js';
import { Access, Caller } from '../http/access.js';
import type { Principal } from '../http/request-context.js';
import { InsightsService } from './insights.service.js';
import { PerformanceService } from './performance.service.js';

const stuckSchema = z.object({
  ...pageQuery,
  state: z.enum(['OPEN', 'RESOLVED']).default('OPEN'),
  carrier: z.string().max(32).optional(),
});
const failedSchema = stuckSchema.extend({
  category: z
    .enum([
      'CUSTOMER_UNAVAILABLE',
      'ADDRESS_ISSUE',
      'REFUSED',
      'PAYMENT_NOT_READY',
      'RESCHEDULE_REQUESTED',
      'OTHER',
    ])
    .optional(),
});
const performanceSchema = z.object({
  periodDays: z.coerce
    .number()
    .refine((days) => [7, 30, 90].includes(days), 'Must be 7, 30 or 90.')
    .default(30),
});

@Controller('api/v1/insights')
export class InsightsController {
  constructor(
    private readonly insights: InsightsService,
    private readonly performance: PerformanceService,
  ) {}

  @Access('VIEWER', 'READ')
  @Get('summary')
  getSummary(@Caller() caller: Principal) {
    return this.performance.summary(caller.tenantId);
  }

  @Access('VIEWER', 'READ')
  @Get('stuck')
  listStuckShipments(
    @Caller() caller: Principal,
    @ValidQuery(stuckSchema) query: z.output<typeof stuckSchema>,
  ) {
    return this.insights.list(caller.tenantId, 'STUCK', query);
  }

  @Access('VIEWER', 'READ')
  @Get('failed-deliveries')
  listFailedDeliveries(
    @Caller() caller: Principal,
    @ValidQuery(failedSchema) query: z.output<typeof failedSchema>,
  ) {
    return this.insights.list(caller.tenantId, 'FAILED_DELIVERY', query);
  }

  @Access('VIEWER', 'READ')
  @Get('carrier-performance')
  getCarrierPerformance(
    @Caller() caller: Principal,
    @ValidQuery(performanceSchema) query: z.output<typeof performanceSchema>,
  ) {
    return this.performance.byCarrier(caller.tenantId, query.periodDays);
  }
}
