import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { pageQuery } from '../common/cursor.js';
import { email, newPassword, text } from '../common/fields.js';
import { IdParam, ValidBody, ValidQuery } from '../common/validation.js';
import { Access, CurrentUser } from '../http/access.js';
import type { UserPrincipal } from '../http/request-context.js';
import { UsersService } from './users.service.js';

const role = z.enum(['OWNER', 'OPERATOR', 'VIEWER']);
const listSchema = z.object(pageQuery);
const createSchema = z.strictObject({ name: text(2, 120), email, password: newPassword, role });
const updateSchema = z
  .strictObject({ name: text(2, 120).optional(), role: role.optional() })
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field.');

@Controller('api/v1/users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Access('OWNER', null)
  @Get()
  listUsers(
    @CurrentUser() caller: UserPrincipal,
    @ValidQuery(listSchema) query: z.output<typeof listSchema>,
  ) {
    return this.users.list(caller.tenantId, query);
  }

  @Access('OWNER', null)
  @Post()
  createUser(
    @CurrentUser() caller: UserPrincipal,
    @ValidBody(createSchema) body: z.output<typeof createSchema>,
  ) {
    return this.users.create(caller, body);
  }

  @Access('OWNER', null)
  @Patch(':id')
  updateUser(
    @CurrentUser() caller: UserPrincipal,
    @IdParam() id: string,
    @ValidBody(updateSchema) body: z.output<typeof updateSchema>,
  ) {
    return this.users.update(caller, id, body);
  }

  @Access('OWNER', null)
  @Delete(':id')
  @HttpCode(204)
  deleteUser(@CurrentUser() caller: UserPrincipal, @IdParam() id: string) {
    return this.users.remove(caller, id);
  }
}
