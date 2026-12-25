import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Webhook } from 'standardwebhooks';
import { TestApp, Workspace } from './support/app.js';

interface Received {
  headers: Record<string, string>;
  body: string;
}

describe('outbound webhooks', () => {
  let app: TestApp;
  let shop: Workspace;
  let server: http.Server;
  let target: string;
  let received: Received[] = [];
  let answer: (response: http.ServerResponse) => void = (response) => response.end('thanks');

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      let body = '';
      request.setEncoding('utf8').on('data', (chunk: string) => (body += chunk));
      request.on('end', () => {
        received.push({ headers: request.headers as Record<string, string>, body });
        answer(response);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    target = `http://${host}/hook`;
    app = await TestApp.start({ env: { WEBHOOK_ALLOWED_HOSTS: host } });
    shop = await app.signup();
  });
  afterAll(async () => {
    await app.stop();
    await new Promise((resolve) => server.close(resolve));
  });

  const addEndpoint = async (url = target) => {
    const { status, body } = await shop.post('/webhook-endpoints', { url });
    expect(status).toBe(201);
    return body;
  };
  const removeEndpoint = (id: string) => shop.delete(`/webhook-endpoints/${id}`);
  const sendTest = async (endpointId: string) => {
    received = [];
    const { status, body } = await shop.post(`/webhook-endpoints/${endpointId}/test`);
    expect(status).toBe(202);
    await app.work();
    return body.id as string;
  };
  const delivery = async (id: string) => (await shop.get(`/webhook-deliveries/${id}`)).body;
  /** Moves to the time of the next attempt and lets the sweep queue it. */
  const nextAttempt = async (id: string) => {
    const { nextAttemptAt } = await delivery(id);
    app.clock.set(new Date(new Date(nextAttemptAt).getTime() + 61_000));
    await shop.signIn();
    await app.runTask('delivery-sweep');
    await app.work();
  };

  it('AC-18.1 a Standard Webhooks library accepts a delivery', async () => {
    const { endpoint, secret } = await addEndpoint();
    const id = await sendTest(endpoint.id);
    expect(received).toHaveLength(1);
    const { headers, body } = received[0]!;
    expect(new Webhook(secret).verify(body, headers)).toMatchObject({ type: 'webhook.test' });
    expect(headers['user-agent']).toBe('TrackRelay-Webhooks/1.0');
    expect(await delivery(id)).toMatchObject({
      status: 'SUCCEEDED',
      eventId: headers['webhook-id'],
      requestBody: body,
      trackingNumber: null,
      eventStatus: null,
      attempts: [{ attempt: 1, responseCode: 200, responseExcerpt: 'thanks', error: null }],
    });
    await removeEndpoint(endpoint.id);
  });

  it('AC-17.1 shows a secret only once and signs with both after a rotation', async () => {
    const { endpoint, secret } = await addEndpoint();
    const path = `/webhook-endpoints/${endpoint.id}`;
    expect(JSON.stringify((await shop.get(path)).body)).not.toContain(secret);
    const rotated = (await shop.post(`${path}/rotate-secret`)).body;
    expect(rotated.secret).not.toBe(secret);
    expect(rotated.previousSecretExpiresAt).toBe(
      new Date(app.clock.now().getTime() + 86_400_000).toISOString(),
    );
    const accepts = (value: string) => {
      const { headers, body } = received[0]!;
      const signatures = headers['webhook-signature']!.split(' ');
      const webhook = new Webhook(value);
      const time = new Date(Number(headers['webhook-timestamp']) * 1000);
      return signatures.includes(webhook.sign(headers['webhook-id']!, time, body));
    };
    await sendTest(endpoint.id);
    expect([accepts(rotated.secret), accepts(secret)]).toEqual([true, true]);
    app.clock.advance(86_400);
    await shop.signIn();
    await sendTest(endpoint.id);
    expect([accepts(rotated.secret), accepts(secret)]).toEqual([true, false]);
    await removeEndpoint(endpoint.id);
  });

  it('AC-17.2 refuses targets that are not public', async () => {
    app.dns.records.set('internal.example.com', ['10.0.0.1']);
    const { endpoint } = await addEndpoint();
    for (const url of [
      'https://internal.example.com/hook',
      'https://169.254.169.254/latest',
      'https://localhost/hook',
      'http://8.8.8.8/hook',
      'https://user@8.8.8.8/hook',
      'https://8.8.8.8:8443/hook',
    ]) {
      const expected = { status: 422, body: { code: 'webhook-url-rejected' } };
      expect(await shop.post('/webhook-endpoints', { url })).toMatchObject(expected);
      expect(await shop.patch(`/webhook-endpoints/${endpoint.id}`, { url })).toMatchObject(
        expected,
      );
    }
    await removeEndpoint(endpoint.id);
  });

  it('AC-17.3 does not contact a name that moved to a private address', async () => {
    app.dns.records.set('hooks.example.com', ['8.8.8.8']);
    const { endpoint } = await addEndpoint('https://hooks.example.com/hook');
    app.dns.records.set('hooks.example.com', ['127.0.0.1']);
    const id = await sendTest(endpoint.id);
    expect(await delivery(id)).toMatchObject({
      status: 'FAILED',
      attemptCount: 1,
      lastError: 'BLOCKED_ADDRESS',
    });
    await removeEndpoint(endpoint.id);
  });

  it('AC-18.2 AC-18.4 retries on the schedule, with the same message, and stops', async () => {
    const { endpoint } = await addEndpoint();
    answer = (response) => response.writeHead(500).end('broken');
    const id = await sendTest(endpoint.id);
    const delays = [30, 120, 600, 1800, 7200, 21_600, 43_200];
    for (const [index, seconds] of delays.entries()) {
      const state = await delivery(id);
      expect(state).toMatchObject({ status: 'RETRYING', attemptCount: index + 1 });
      const wait = (new Date(state.nextAttemptAt).getTime() - app.clock.now().getTime()) / 1000;
      expect(wait).toBeGreaterThanOrEqual(seconds);
      expect(wait).toBeLessThanOrEqual(seconds * 1.1);
      await nextAttempt(id);
    }
    const failed = await delivery(id);
    expect(failed).toMatchObject({
      status: 'FAILED',
      attemptCount: 8,
      maxAttempts: 8,
      nextAttemptAt: null,
      responseCode: 500,
      lastError: 'HTTP_STATUS',
    });
    expect(failed.attempts).toHaveLength(8);
    expect(received).toHaveLength(8);
    expect(new Set(received.map(({ headers }) => headers['webhook-id'])).size).toBe(1);
    expect(new Set(received.map(({ body }) => body)).size).toBe(1);

    app.clock.advance(86_400);
    await app.runTask('delivery-sweep');
    await app.work();
    expect(received).toHaveLength(8);
    answer = (response) => response.end('thanks');
    await shop.signIn();
    await removeEndpoint(endpoint.id);
  });

  it('AC-18.2 a target that does not answer is retried', async () => {
    const { endpoint } = await addEndpoint();
    answer = () => undefined;
    const id = await sendTest(endpoint.id);
    expect(await delivery(id)).toMatchObject({ status: 'RETRYING', lastError: 'TIMEOUT' });
    answer = (response) => response.end('thanks');
    await nextAttempt(id);
    expect(await delivery(id)).toMatchObject({ status: 'SUCCEEDED', attemptCount: 2 });
    await removeEndpoint(endpoint.id);
  });

  it('AC-18.2 does not follow a redirect', async () => {
    const { endpoint } = await addEndpoint();
    answer = (response) => response.writeHead(307, { location: target }).end();
    const id = await sendTest(endpoint.id);
    answer = (response) => response.end('thanks');
    expect(received).toHaveLength(1);
    expect(await delivery(id)).toMatchObject({ lastError: 'REDIRECT_NOT_FOLLOWED' });
    await removeEndpoint(endpoint.id);
  });

  it('waits as long as the target asks', async () => {
    const { endpoint } = await addEndpoint();
    answer = (response) => response.writeHead(429, { 'retry-after': '900' }).end();
    const id = await sendTest(endpoint.id);
    answer = (response) => response.end('thanks');
    const { nextAttemptAt } = await delivery(id);
    expect(new Date(nextAttemptAt)).toEqual(new Date(app.clock.now().getTime() + 900_000));
    await removeEndpoint(endpoint.id);
  });

  it('switches an endpoint off that is gone', async () => {
    const { endpoint } = await addEndpoint();
    answer = (response) => response.writeHead(410).end();
    const id = await sendTest(endpoint.id);
    answer = (response) => response.end('thanks');
    expect((await delivery(id)).status).toBe('FAILED');
    const path = `/webhook-endpoints/${endpoint.id}`;
    expect((await shop.get(path)).body).toMatchObject({ active: false, disabledReason: 'GONE' });
    expect(await shop.post(`${path}/test`)).toMatchObject({
      status: 409,
      body: { code: 'endpoint-inactive' },
    });
    expect((await shop.patch(path, { active: true })).body).toMatchObject({
      active: true,
      disabledReason: null,
    });
    await removeEndpoint(endpoint.id);
  });

  it('AC-18.3 a delivery continues after a crash at any point', async () => {
    const { endpoint } = await addEndpoint();
    // The process stops after the commit: the job is lost, the delivery is not.
    const lostJob = (await shop.post(`/webhook-endpoints/${endpoint.id}/test`)).body.id;
    await app.prisma.$executeRaw`DELETE FROM pgboss.job WHERE name = 'webhook-deliver'`;
    app.clock.advance(61);
    await app.runTask('delivery-sweep');
    await app.work();
    expect((await delivery(lostJob)).status).toBe('SUCCEEDED');

    // The process stops while it sends.
    const lostWorker = (await shop.post(`/webhook-endpoints/${endpoint.id}/test`)).body.id;
    await app.prisma.$executeRaw`DELETE FROM pgboss.job WHERE name = 'webhook-deliver'`;
    await app.prisma.webhookDelivery.update({
      where: { id: lostWorker },
      data: { status: 'IN_PROGRESS', attemptCount: 1, leaseUntil: app.clock.now() },
    });
    await app.prisma.webhookAttempt.create({
      data: { deliveryId: lostWorker, attempt: 1, startedAt: app.clock.now() },
    });
    app.clock.advance(1);
    await app.runTask('delivery-sweep');
    expect(await delivery(lostWorker)).toMatchObject({
      status: 'RETRYING',
      attempts: [{ error: 'WORKER_LOST', durationMs: null }],
    });
    await nextAttempt(lostWorker);
    expect(await delivery(lostWorker)).toMatchObject({ status: 'SUCCEEDED', attemptCount: 2 });
    await removeEndpoint(endpoint.id);
  });

  it('AC-19.1 AC-19.2 lists deliveries and replays one', async () => {
    const { endpoint } = await addEndpoint();
    const other = await addEndpoint();
    const id = await sendTest(endpoint.id);
    await sendTest(other.endpoint.id);
    expect(await shop.deliveries(`&endpointId=${endpoint.id}`)).toHaveLength(1);
    expect(await shop.deliveries(`&endpointId=${endpoint.id}&status=FAILED`)).toEqual([]);

    const replayed = await shop.post(`/webhook-deliveries/${id}/replay`);
    expect(replayed).toMatchObject({ status: 202, body: { replayOf: id, status: 'PENDING' } });
    expect(await shop.post(`/webhook-deliveries/${replayed.body.id}/replay`)).toMatchObject({
      status: 409,
      body: { code: 'delivery-in-flight' },
    });
    received = [];
    await app.work();
    const [first, second] = [await delivery(id), await delivery(replayed.body.id)];
    expect(second).toMatchObject({ status: 'SUCCEEDED', eventId: first.eventId });
    expect(received).toMatchObject([{ body: first.requestBody }]);

    await shop.patch(`/webhook-endpoints/${endpoint.id}`, { active: false });
    expect(await shop.post(`/webhook-deliveries/${id}/replay`)).toMatchObject({
      status: 409,
      body: { code: 'endpoint-inactive' },
    });
    const stranger = await app.signup();
    expect((await stranger.get(`/webhook-deliveries/${id}`)).status).toBe(404);
    expect((await stranger.post(`/webhook-deliveries/${id}/replay`)).status).toBe(404);
    expect((await stranger.get(`/webhook-endpoints/${endpoint.id}`)).status).toBe(404);
    await removeEndpoint(endpoint.id);
    await removeEndpoint(other.endpoint.id);
  });

  it('AC-20.1 the test receiver checks signatures and answers as its mode says', async () => {
    const { endpoint } = await shop.receiveWebhooks();
    const setMode = (mode: string) => shop.put('/test-receiver', { mode });
    const latest = async () => (await shop.get('/test-receiver/messages?limit=1')).body.data[0];

    let id = await sendTest(endpoint.id);
    expect((await delivery(id)).status).toBe('SUCCEEDED');
    expect(await latest()).toMatchObject({ signatureValid: true, respondedWith: 200 });

    await setMode('FAIL');
    id = await sendTest(endpoint.id);
    expect(await delivery(id)).toMatchObject({ status: 'RETRYING', responseCode: 500 });

    await setMode('FLAKY');
    id = await sendTest(endpoint.id);
    await nextAttempt(id);
    expect((await delivery(id)).status).toBe('RETRYING');
    await nextAttempt(id);
    expect(await delivery(id)).toMatchObject({ status: 'SUCCEEDED', attemptCount: 3 });

    await setMode('TIMEOUT');
    id = await sendTest(endpoint.id);
    expect(await delivery(id)).toMatchObject({ status: 'RETRYING', lastError: 'TIMEOUT' });

    await setMode('OK');
    const { url } = (await shop.get('/test-receiver')).body;
    const forged = await app.call('post', new URL(url).pathname, { body: { forged: true } });
    expect(forged.status).toBe(200);
    expect(await latest()).toMatchObject({ signatureValid: false, body: '{"forged":true}' });
    const unknown = await app.call('post', `/test-receiver/${'0'.repeat(48)}`, { body: {} });
    expect(unknown.status).toBe(404);
  });
});
