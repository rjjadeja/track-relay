import { Controller, Get, HttpCode, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { pageQuery } from '../common/cursor.js';
import { ProblemException } from '../common/problem.js';
import { ValidBody, ValidQuery } from '../common/validation.js';
import { Access, Caller, Public } from '../http/access.js';
import { rawBodyOf, singleHeaders } from '../http/body.js';
import type { Principal } from '../http/request-context.js';
import { TestReceiverService } from './test-receiver.service.js';

const pageSchema = z.object(pageQuery);
const modeSchema = z.strictObject({ mode: z.enum(['OK', 'FAIL', 'TIMEOUT', 'FLAKY']) });

@Controller('api/v1/test-receiver')
export class TestReceiverController {
  constructor(private readonly receiver: TestReceiverService) {}

  @Access('VIEWER', 'READ')
  @Get()
  getTestReceiver(@Caller() caller: Principal) {
    return this.receiver.get(caller.tenantId);
  }

  @Access('OPERATOR', 'READ_WRITE')
  @Put()
  updateTestReceiver(
    @Caller() caller: Principal,
    @ValidBody(modeSchema) body: z.output<typeof modeSchema>,
  ) {
    return this.receiver.setMode(caller.tenantId, body.mode);
  }

  @Access('VIEWER', 'READ')
  @Get('messages')
  listTestReceiverMessages(
    @Caller() caller: Principal,
    @ValidQuery(pageSchema) query: z.output<typeof pageSchema>,
  ) {
    return this.receiver.messages(caller.tenantId, query);
  }

  @Public()
  @Post(':token')
  @HttpCode(200)
  async receiveTestWebhook(@Param('token') token: string, @Req() request: Request) {
    const answer = await this.receiver.receive(token, singleHeaders(request), rawBodyOf(request));
    if (answer.delayMs > 0) await delay(answer.delayMs, undefined, { ref: false });
    if (answer.status === 500) {
      throw new ProblemException('internal-error', 'The test receiver is set to fail.');
    }
    return { received: true };
  }
}
