import { Module } from '@nestjs/common';
import { CarriersModule } from '../carriers/carriers.module.js';
import { RegistrationService } from './registration.service.js';
import { ShipmentViewsModule } from './shipment-views.module.js';
import { ShipmentsController } from './shipments.controller.js';
import { ShipmentsService } from './shipments.service.js';

@Module({
  imports: [CarriersModule, ShipmentViewsModule],
  controllers: [ShipmentsController],
  providers: [RegistrationService, ShipmentsService],
  exports: [RegistrationService],
})
export class ShipmentsModule {}
