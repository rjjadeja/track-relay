import { Controller, Get, Put } from '@nestjs/common';
import { z } from 'zod';
import { pageQuery } from '../common/cursor.js';
import { CANONICAL_STATUSES } from '../common/status.js';
import { IdParam, ValidBody, ValidQuery } from '../common/validation.js';
import { Access, Caller, CurrentUser } from '../http/access.js';
import type { Principal, UserPrincipal } from '../http/request-context.js';
import { StatusMappingsService } from './status-mappings.service.js';

const listSchema = z.object({
  ...pageQuery,
  reviewed: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  carrier: z.string().max(32).optional(),
  status: z.enum(CANONICAL_STATUSES).optional(),
  source: z.enum(['RULE', 'AI', 'HUMAN']).optional(),
});
const putSchema = z.strictObject({ status: z.enum(CANONICAL_STATUSES) });

@Controller('api/v1/status-mappings')
export class StatusMappingsController {
  constructor(private readonly mappings: StatusMappingsService) {}

  @Access('VIEWER', 'READ')
  @Get()
  listStatusMappings(
    @Caller() caller: Principal,
    @ValidQuery(listSchema) query: z.output<typeof listSchema>,
  ) {
    return this.mappings.list(caller.tenantId, query);
  }

  @Access('OPERATOR', null)
  @Put(':id')
  updateStatusMapping(
    @CurrentUser() caller: UserPrincipal,
    @IdParam() id: string,
    @ValidBody(putSchema) body: z.output<typeof putSchema>,
  ) {
    return this.mappings.update(caller, id, body.status);
  }
}
