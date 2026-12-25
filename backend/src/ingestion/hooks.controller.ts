import { Controller, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../http/access.js';
import { rawBodyOf, singleHeaders } from '../http/body.js';
import { InboundWebhooks } from './inbound-webhooks.service.js';

@Controller('api/v1/hooks')
export class HooksController {
  constructor(private readonly webhooks: InboundWebhooks) {}

  @Public()
  @Post(':carrier/:tenantKey')
  @HttpCode(200)
  receiveCarrierWebhook(
    @Param('carrier') slug: string,
    @Param('tenantKey') key: string,
    @Req() request: Request,
  ) {
    return this.webhooks.receive(slug, key, singleHeaders(request), rawBodyOf(request));
  }
}
