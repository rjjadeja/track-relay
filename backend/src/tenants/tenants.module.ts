import { Module } from '@nestjs/common';
import { CarriersModule } from '../carriers/carriers.module.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';
import { WorkspacesService } from './workspaces.service.js';

@Module({
  imports: [CarriersModule],
  controllers: [UsersController],
  providers: [UsersService, WorkspacesService],
  exports: [WorkspacesService],
})
export class TenantsModule {}
