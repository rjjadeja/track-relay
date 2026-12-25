import { Module } from '@nestjs/common';
import { CarriersModule } from '../carriers/carriers.module.js';
import { IngestionModule } from '../ingestion/ingestion.module.js';
import { ShipmentViewsModule } from '../shipments/shipment-views.module.js';
import { ShipmentsModule } from '../shipments/shipments.module.js';
import { SimulatorPusher } from './pusher.service.js';
import { SimulatorController } from './simulator.controller.js';
import { SimulatorService } from './simulator.service.js';

@Module({
  imports: [CarriersModule, IngestionModule, ShipmentsModule, ShipmentViewsModule],
  controllers: [SimulatorController],
  providers: [SimulatorService, SimulatorPusher],
  exports: [SimulatorService, SimulatorPusher],
})
export class SimulatorModule {}
