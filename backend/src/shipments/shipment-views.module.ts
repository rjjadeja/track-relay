import { Module } from '@nestjs/common';
import { CarriersModule } from '../carriers/carriers.module.js';
import { ShipmentViews } from './shipment-views.service.js';

@Module({ imports: [CarriersModule], providers: [ShipmentViews], exports: [ShipmentViews] })
export class ShipmentViewsModule {}
