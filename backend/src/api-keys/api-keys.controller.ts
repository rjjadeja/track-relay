import { Controller, Delete, Get, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { pageQuery } from '../common/cursor.js';
import { text } from '../common/fields.js';
import { IdParam, ValidBody, ValidQuery } from '../common/validation.js';
import { Access, CurrentUser } from '../http/access.js';
import type { UserPrincipal } from '../http/request-context.js';
import { ApiKeysService } from './api-keys.service.js';

const listSchema = z.object(pageQuery);
const createSchema = z.strictObject({
  name: text(1, 80),
  scope: z.enum(['READ', 'READ_WRITE']).default('READ_WRITE'),
  expiresAt: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .nullish(),
});

@Controller('api/v1/api-keys')
export class ApiKeysController {
  constructor(private readonly apiKeys: ApiKeysService) {}

  @Access('OWNER', null)
  @Get()
  listApiKeys(
    @CurrentUser() caller: UserPrincipal,
    @ValidQuery(listSchema) query: z.output<typeof listSchema>,
  ) {
    return this.apiKeys.list(caller.tenantId, query);
  }

  @Access('OWNER', null)
  @Post()
  createApiKey(
    @CurrentUser() caller: UserPrincipal,
    @ValidBody(createSchema) body: z.output<typeof createSchema>,
  ) {
    return this.apiKeys.create(caller, body);
  }

  @Access('OWNER', null)
  @Delete(':id')
  @HttpCode(204)
  revokeApiKey(@CurrentUser() caller: UserPrincipal, @IdParam() id: string) {
    return this.apiKeys.revoke(caller.tenantId, id);
  }
}
