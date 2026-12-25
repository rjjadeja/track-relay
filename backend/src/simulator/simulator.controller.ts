import { Controller, Get, Post } from '@nestjs/common';
import { z } from 'zod';
import { text } from '../common/fields.js';
import { ValidBody } from '../common/validation.js';
import type { SimulatorScenario } from '../generated/prisma/enums.js';
import { Access, Caller } from '../http/access.js';
import type { Principal } from '../http/request-context.js';
import { SCENARIOS } from './scripts.js';
import { SimulatorService } from './simulator.service.js';

const createSchema = z.strictObject({
  scenario: z.enum(SCENARIOS.map(({ code }) => code) as [SimulatorScenario]),
  count: z.number().int().min(1).max(10).default(1),
  timeScale: z.number().int().min(60).max(1440).default(720),
  channel: z.enum(['POLL', 'WEBHOOK', 'BOTH']).default('BOTH'),
  seed: z.number().int().min(0).max(2_147_483_647).optional(),
  reference: text(0, 100).optional(),
});

@Controller('api/v1/simulator')
export class SimulatorController {
  constructor(private readonly simulator: SimulatorService) {}

  @Access('VIEWER', 'READ')
  @Get('scenarios')
  listScenarios() {
    return this.simulator.scenarios();
  }

  @Access('OPERATOR', 'READ_WRITE')
  @Post('shipments')
  createSimulatedShipments(
    @Caller() caller: Principal,
    @ValidBody(createSchema) body: z.output<typeof createSchema>,
  ) {
    return this.simulator.create(caller, body);
  }
}
