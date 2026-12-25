import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import { CommonModule } from '../src/common/common.module.js';
import { APP_CONFIG } from '../src/common/config.js';
import { newId } from '../src/common/ids.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { PrismaService, Tx } from '../src/database/prisma.service.js';
import { QueueService } from '../src/database/queue.service.js';
import { testConfig } from './support/env.js';

describe('AC-18.3 jobs join the transaction of the application', () => {
  let module: TestingModule;
  let prisma: PrismaService;
  let queue: QueueService;

  beforeAll(async () => {
    module = await Test.createTestingModule({ imports: [CommonModule, DatabaseModule] })
      .overrideProvider(APP_CONFIG)
      .useValue(testConfig())
      .compile();
    prisma = module.get(PrismaService);
    queue = module.get(QueueService);
    await queue.start();
  });

  afterAll(async () => {
    await queue.stop();
    await module.close();
  });

  const writeRowAndJob = async (tx: Tx, id: string) => {
    await tx.tenant.create({ data: { id, name: 'Queue test' } });
    await queue.send('webhook-deliver', { deliveryId: id }, { tx });
  };
  const jobsFor = (id: string) =>
    prisma.$queryRaw<unknown[]>`SELECT id FROM pgboss.job WHERE data->>'deliveryId' = ${id}`;

  it('leaves neither row nor job after a rollback', async () => {
    const id = newId();
    let seenInside = 0;
    await expect(
      prisma.withTransaction(async (tx) => {
        await writeRowAndJob(tx, id);
        const inside = await tx.$queryRaw<
          unknown[]
        >`SELECT id FROM pgboss.job WHERE data->>'deliveryId' = ${id}`;
        seenInside = inside.length;
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');

    expect(seenInside).toBe(1);
    expect(await jobsFor(id)).toHaveLength(0);
    expect(await prisma.tenant.findUnique({ where: { id } })).toBeNull();
  });

  it('hides the job until the commit and delivers it afterwards', async () => {
    const id = newId();
    const handled: string[] = [];
    queue.handle('webhook-deliver', ({ deliveryId }) => {
      handled.push(deliveryId);
      return Promise.resolve();
    });

    await prisma.withTransaction(async (tx) => {
      await writeRowAndJob(tx, id);
      expect(await queue.drain('webhook-deliver')).toBe(0);
    });

    expect(await queue.drain('webhook-deliver')).toBe(1);
    expect(handled).toEqual([id]);
    await prisma.tenant.delete({ where: { id } });
  });
});
