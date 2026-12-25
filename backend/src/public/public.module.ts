import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { CarriersModule } from '../carriers/carriers.module.js';
import { PublicController } from './public.controller.js';

@Module({ imports: [CarriersModule, AiModule], controllers: [PublicController] })
export class PublicModule {}
