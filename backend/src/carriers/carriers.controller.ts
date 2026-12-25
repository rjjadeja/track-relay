import { Controller, Delete, Get, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { pageQuery } from '../common/cursor.js';
import { trackingNumber } from '../common/tracking-number.js';
import { ValidBody, ValidQuery } from '../common/validation.js';
import { Access, Caller, CurrentUser } from '../http/access.js';
import type { Principal, UserPrincipal } from '../http/request-context.js';
import { CarrierAccountsService } from './carrier-accounts.service.js';
import { CarriersService } from './carriers.service.js';

const listSchema = z.object(pageQuery);
const detectSchema = z.strictObject({ trackingNumber });
const putSchema = z.strictObject({
  credentials: z.record(z.string(), z.string().min(1).max(2048)),
  enabled: z.boolean().default(true),
});

@Controller('api/v1')
export class CarriersController {
  constructor(
    private readonly carriers: CarriersService,
    private readonly accounts: CarrierAccountsService,
  ) {}

  @Access('VIEWER', 'READ')
  @Get('carriers')
  listCarriers(
    @Caller() caller: Principal,
    @ValidQuery(listSchema) query: z.output<typeof listSchema>,
  ) {
    return this.carriers.list(caller.tenantId, query);
  }

  @Access('VIEWER', 'READ')
  @Post('carriers/detect')
  @HttpCode(200)
  detectCarrier(
    @Caller() caller: Principal,
    @ValidBody(detectSchema) body: z.output<typeof detectSchema>,
  ) {
    return this.carriers.detect(caller.tenantId, body.trackingNumber);
  }

  @Access('OWNER', null)
  @Get('carrier-accounts')
  listCarrierAccounts(
    @CurrentUser() caller: UserPrincipal,
    @ValidQuery(listSchema) query: z.output<typeof listSchema>,
  ) {
    return this.accounts.list(caller.tenantId, query);
  }

  @Access('OWNER', null)
  @Get('carrier-accounts/:carrier')
  getCarrierAccount(@CurrentUser() caller: UserPrincipal, @Param('carrier') carrier: string) {
    return this.accounts.get(caller.tenantId, carrier);
  }

  @Access('OWNER', null)
  @Put('carrier-accounts/:carrier')
  async putCarrierAccount(
    @CurrentUser() caller: UserPrincipal,
    @Param('carrier') carrier: string,
    @ValidBody(putSchema) body: z.output<typeof putSchema>,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { created, account } = await this.accounts.put(caller, carrier, body);
    response.status(created ? 201 : 200);
    return account;
  }

  @Access('OWNER', null)
  @Delete('carrier-accounts/:carrier')
  @HttpCode(204)
  deleteCarrierAccount(@CurrentUser() caller: UserPrincipal, @Param('carrier') carrier: string) {
    return this.accounts.remove(caller.tenantId, carrier);
  }

  @Access('OWNER', null)
  @Post('carrier-accounts/:carrier/rotate-inbound-key')
  @HttpCode(200)
  rotateInboundKey(@CurrentUser() caller: UserPrincipal, @Param('carrier') carrier: string) {
    return this.accounts.rotateInboundKey(caller.tenantId, carrier);
  }
}
