import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';
import { QueueService } from './queue.service.js';

@Global()
@Module({ providers: [PrismaService, QueueService], exports: [PrismaService, QueueService] })
export class DatabaseModule {}
