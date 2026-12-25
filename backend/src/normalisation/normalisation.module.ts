import { Module } from '@nestjs/common';
import { CarriersModule } from '../carriers/carriers.module.js';
import { MappingResolver } from './mapping-resolver.service.js';
import { StatusMappingsController } from './status-mappings.controller.js';
import { StatusMappingsService } from './status-mappings.service.js';

@Module({
  imports: [CarriersModule],
  controllers: [StatusMappingsController],
  providers: [MappingResolver, StatusMappingsService],
  exports: [MappingResolver],
})
export class NormalisationModule {}
