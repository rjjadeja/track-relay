import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { Prisma, PrismaClient } from '../generated/prisma/client.js';

const POOL_SIZE = 8;

export type Tx = Prisma.TransactionClient;

@Injectable()
export class PrismaService extends PrismaClient implements OnApplicationShutdown {
  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super({ adapter: new PrismaPg({ connectionString: config.databaseUrl, max: POOL_SIZE }) });
  }

  /** Runs `work` in one READ COMMITTED transaction. */
  withTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.$transaction(work, { maxWait: 10_000, timeout: 20_000 });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.$disconnect();
  }
}

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
