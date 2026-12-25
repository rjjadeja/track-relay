import { afterAll, describe, expect, it } from '@jest/globals';
import { setTimeout as delay } from 'node:timers/promises';
import { TestApp } from './support/app.js';
import { FakeCarrier } from './support/fakes.js';

describe('AC-27.2 restart after a long stop', () => {
  let app: TestApp | undefined;

  afterAll(() => app?.stop());

  it('does overdue work once and soon', async () => {
    const swift = new FakeCarrier('swift');
    const carriers = [() => swift];
    app = await TestApp.start({ carriers });
    const shop = await app.signup();
    await shop.configure('swift', { token: 'a' });
    const { id } = await shop.register('SWIFT0001');
    const { endpoint } = await shop.receiveWebhooks();
    const sent = await shop.post(`/webhook-endpoints/${endpoint.id}/test`);
    await app.prisma.$executeRaw`DELETE FROM pgboss.job`;
    const { clock } = app;
    await app.stop();

    clock.advance(20 * 3600);
    app = await TestApp.start({
      carriers,
      clock,
      keepData: true,
      env: { SCHEDULER_ENABLED: 'true' },
    });
    // The receiver has another port after the restart.
    const url = `${app.url}/api/v1/test-receiver/`;
    await app.prisma.$executeRaw`
      UPDATE webhook_endpoint SET url = ${url} || split_part(url, '/test-receiver/', 2)`;
    const { prisma } = app;
    const isDone = async () => {
      const delivery = await prisma.webhookDelivery.findUniqueOrThrow({
        where: { id: sent.body.id },
      });
      const shipment = await prisma.shipment.findUniqueOrThrow({ where: { id } });
      return delivery.status === 'SUCCEEDED' && shipment.lastPolledAt !== null;
    };
    for (let waited = 0; waited < 100 && !(await isDone()); waited += 1) await delay(200);
    expect(await isDone()).toBe(true);
    expect(swift.calls).toHaveLength(1);
    expect(await prisma.webhookAttempt.count()).toBe(1);

    const tasks = await prisma.scheduledTask.findMany();
    expect(tasks.length).toBeGreaterThan(5);
    for (const task of tasks) {
      expect([task.name, task.nextRunAt > clock.now()]).toEqual([task.name, true]);
      expect([task.name, task.lastError]).toEqual([task.name, null]);
    }
    expect((await app.call('get', '/health')).body.status).toBe('ok');
  });
});
