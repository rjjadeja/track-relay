import { expect } from '@jest/globals';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { createServer, type AddressInfo } from 'node:net';
import request from 'supertest';
import { LLM_PROVIDER } from '../../src/ai/llm-gateway.service.js';
import { AppModule } from '../../src/app.module.js';
import type { AdapterFactory } from '../../src/carriers/adapter.js';
import { ADAPTER_FACTORIES, ADAPTERS } from '../../src/carriers/registry.js';
import { Clock } from '../../src/common/clock.js';
import { APP_CONFIG } from '../../src/common/config.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { QUEUE_NAMES, QueueService } from '../../src/database/queue.service.js';
import { configureApp } from '../../src/http/configure-app.js';
import { SchedulerService } from '../../src/scheduler/scheduler.service.js';
import { DnsResolver } from '../../src/webhooks-out/url-policy.js';
import { contractErrors } from './contract.js';
import { emptyDatabase } from './database.js';
import { testConfig } from './env.js';
import { FakeClock, FakeDns, FakeProvider } from './fakes.js';

export const PASSWORD = 'correct horse battery';

interface Options {
  env?: Record<string, string>;
  carriers?: AdapterFactory[];
  /** Without a provider the service runs in fallback mode. */
  provider?: FakeProvider;
  clock?: FakeClock;
  /** Continues with the data of an earlier application. */
  keepData?: boolean;
}

export interface Reply<T = any> {
  status: number;
  body: T;
  headers: Record<string, string>;
}

let counter = 0;

/** The whole application on a real port, with a clock and background work that the test controls. */
export class TestApp {
  private constructor(
    readonly nest: NestExpressApplication,
    readonly url: string,
    readonly clock: FakeClock,
    readonly dns: FakeDns,
  ) {}

  static async start(options: Options = {}): Promise<TestApp> {
    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    const config = testConfig({
      PORT: String(port),
      PUBLIC_API_URL: url,
      TRUST_PROXY_HOPS: '1',
      ...options.env,
    });
    if (!options.keepData) await emptyDatabase(config.databaseUrl);
    const clock = options.clock ?? new FakeClock();
    const dns = new FakeDns();
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APP_CONFIG)
      .useValue(config)
      .overrideProvider(Clock)
      .useValue(clock)
      .overrideProvider(DnsResolver)
      .useValue(dns)
      .overrideProvider(LLM_PROVIDER)
      .useValue(options.provider ?? null)
      .overrideProvider(ADAPTER_FACTORIES)
      .useValue([...ADAPTERS, ...(options.carriers ?? [])])
      .compile();
    const nest = module.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(nest);
    await nest.listen(port, '127.0.0.1');
    return new TestApp(nest, url, clock, dns);
  }

  get prisma(): PrismaService {
    return this.nest.get(PrismaService);
  }

  stop(): Promise<void> {
    return this.nest.close();
  }

  runTask(name: string): Promise<void> {
    return this.nest.get(SchedulerService).runTask(name);
  }

  /** Handles the jobs that are due, including those that they create. */
  async work(): Promise<void> {
    const queue = this.nest.get(QueueService);
    let handled: number;
    do {
      handled = 0;
      for (const name of QUEUE_NAMES) handled += await queue.drain(name);
    } while (handled > 0);
  }

  /** What the background does in a few seconds: polls, pushes and everything that follows. */
  async tick(): Promise<void> {
    await this.runTask('poll-dispatch');
    await this.runTask('simulator-push');
    await this.work();
  }

  /** Moves the time forward step by step and lets the background work after every step. */
  async pass(seconds: number, step: number): Promise<void> {
    for (let passed = 0; passed < seconds; passed += step) {
      this.clock.advance(Math.min(step, seconds - passed));
      await this.tick();
    }
  }

  /** Sends a request and checks that the answer matches the API contract. */
  async call(
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    options: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<Reply> {
    const target = path.startsWith('/api/') || path === '/health' ? path : `/api/v1${path}`;
    const call = request(this.url)[method](target);
    // Limits count per client address, so every request has its own unless a test sets one.
    call.set('X-Forwarded-For', nextAddress());
    if (options.token) call.set('Authorization', `Bearer ${options.token}`);
    for (const [name, value] of Object.entries(options.headers ?? {})) call.set(name, value);
    const response = await (options.body === undefined ? call : call.send(options.body as object));
    const { status, headers } = response;
    const body: unknown = status === 204 ? undefined : response.body;
    expect(contractErrors(method, target.split('?')[0]!, status, body)).toEqual([]);
    return { status, body, headers: headers as Record<string, string> };
  }

  async signup(): Promise<Workspace> {
    counter += 1;
    const email = `owner-${counter}@example.com`;
    const { status, body } = await this.call('post', '/auth/signup', {
      body: { workspaceName: `Shop ${counter}`, name: 'Owner', email, password: PASSWORD },
    });
    expect(status).toBe(201);
    return new Workspace(this, body.accessToken, body.refreshToken, email, body.tenant.id);
  }
}

/** Calls the API as the owner of one workspace. */
export class Workspace {
  constructor(
    readonly app: TestApp,
    public token: string,
    readonly refreshToken: string,
    readonly email: string,
    readonly tenantId: string,
  ) {}

  get(path: string) {
    return this.app.call('get', path, { token: this.token });
  }

  post(path: string, body?: unknown) {
    return this.app.call('post', path, { token: this.token, body });
  }

  put(path: string, body: unknown) {
    return this.app.call('put', path, { token: this.token, body });
  }

  patch(path: string, body: unknown) {
    return this.app.call('patch', path, { token: this.token, body });
  }

  delete(path: string) {
    return this.app.call('delete', path, { token: this.token });
  }

  /** Access tokens live 15 minutes, so a test that moves the clock signs in again. */
  async signIn(): Promise<void> {
    const { body } = await this.app.call('post', '/auth/login', {
      body: { email: this.email, password: PASSWORD },
    });
    this.token = body.accessToken;
  }

  async apiKey(scope: 'READ' | 'READ_WRITE' = 'READ_WRITE'): Promise<string> {
    return (await this.post('/api-keys', { name: 'Test key', scope })).body.key;
  }

  async configure(carrier: string, credentials: Record<string, string>): Promise<any> {
    const { status, body } = await this.put(`/carrier-accounts/${carrier}`, { credentials });
    expect([200, 201]).toContain(status);
    return body;
  }

  async register(trackingNumber: string, carrier?: string): Promise<any> {
    const { status, body } = await this.post('/shipments', { trackingNumber, carrier });
    expect(status).toBe(201);
    return body;
  }

  async simulate(options: object): Promise<any> {
    const { status, body } = await this.post('/simulator/shipments', { seed: 0, ...options });
    expect(status).toBe(201);
    return body.data[0];
  }

  async shipment(id: string): Promise<any> {
    return (await this.get(`/shipments/${id}`)).body;
  }

  /** Adds an endpoint that points to the test receiver of the workspace. */
  async receiveWebhooks(events?: string[]): Promise<any> {
    const { url } = (await this.get('/test-receiver')).body;
    const { status, body } = await this.post('/webhook-endpoints', { url, events });
    expect(status).toBe(201);
    return body;
  }

  async deliveries(query = ''): Promise<any[]> {
    return (await this.get(`/webhook-deliveries?limit=100${query}`)).body.data;
  }
}

function nextAddress(): string {
  counter += 1;
  return [10, (counter >> 16) & 255, (counter >> 8) & 255, counter & 255].join('.');
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}
