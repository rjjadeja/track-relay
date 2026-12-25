import { Injectable } from '@nestjs/common';
import { addSeconds, Clock } from '../common/clock.js';
import { decodeCursor, olderThan, timeAndId, toPage } from '../common/cursor.js';
import { newId } from '../common/ids.js';
import { notFound, ProblemException } from '../common/problem.js';
import { assertQuota } from '../common/quotas.js';
import { RandomSource } from '../common/random.js';
import { newWebhookSecret } from '../common/webhook-signature.js';
import { PrismaService } from '../database/prisma.service.js';
import type { WebhookEndpoint } from '../generated/prisma/client.js';
import type { Principal } from '../http/request-context.js';
import { lockTenant } from '../tenants/tenant.lock.js';
import { assertActive, DeliveriesService } from './deliveries.service.js';
import { EndpointSecrets } from './endpoint-secrets.service.js';
import { OutboxService } from './outbox.service.js';
import { TestReceiverService } from './test-receiver.service.js';
import { WebhookUrlPolicy } from './url-policy.js';

const ROTATION_SECONDS = 86_400;

export interface EndpointInput {
  url: string;
  description?: string | null;
  events: string[];
}

@Injectable()
export class EndpointsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: WebhookUrlPolicy,
    private readonly secrets: EndpointSecrets,
    private readonly outbox: OutboxService,
    private readonly deliveries: DeliveriesService,
    private readonly testReceiver: TestReceiverService,
    private readonly random: RandomSource,
    private readonly clock: Clock,
  ) {}

  async list(tenantId: string, query: { limit: number; cursor?: string }) {
    const after = decodeCursor(query.cursor, {}, timeAndId);
    const rows = await this.prisma.webhookEndpoint.findMany({
      where: { tenantId, ...olderThan('createdAt', after) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    return toPage(
      rows,
      query.limit,
      {},
      (row) => [row.createdAt.toISOString(), row.id],
      (all) => all.map(toView),
    );
  }

  async create(caller: Principal, input: EndpointInput) {
    const url = await this.acceptUrl(caller, input.url);
    const id = newId();
    const secret = this.newSecret();
    const endpoint = await this.prisma.withTransaction(async (tx) => {
      await lockTenant(tx, caller.tenantId);
      const count = await tx.webhookEndpoint.count({ where: { tenantId: caller.tenantId } });
      assertQuota('webhookEndpoints', count + 1, caller.isDemo);
      return tx.webhookEndpoint.create({
        data: {
          id,
          tenantId: caller.tenantId,
          url,
          description: input.description ?? null,
          events: input.events,
          secretEnc: this.secrets.seal(id, secret),
          createdAt: this.clock.now(),
        },
      });
    });
    return { endpoint: toView(endpoint), secret, previousSecretExpiresAt: null };
  }

  async get(tenantId: string, id: string) {
    return toView(await this.find(tenantId, id));
  }

  async update(
    caller: Principal,
    id: string,
    input: Partial<EndpointInput> & { active?: boolean },
  ) {
    await this.find(caller.tenantId, id);
    const { url, active, ...rest } = input;
    const updated = await this.prisma.webhookEndpoint.update({
      where: { id, tenantId: caller.tenantId },
      data: {
        ...rest,
        ...(url === undefined ? {} : { url: await this.acceptUrl(caller, url) }),
        ...(active === undefined ? {} : { active, disabledReason: active ? null : 'OWNER' }),
      },
    });
    return toView(updated);
  }

  async remove(tenantId: string, id: string): Promise<void> {
    const { count } = await this.prisma.webhookEndpoint.deleteMany({ where: { id, tenantId } });
    if (count === 0) throw notFound('The webhook endpoint');
  }

  /** The old secret stays valid for a day, so receivers can change without a gap. */
  async rotateSecret(tenantId: string, id: string) {
    const current = await this.find(tenantId, id);
    const secret = this.newSecret();
    const previousSecretExpiresAt = addSeconds(this.clock.now(), ROTATION_SECONDS);
    const endpoint = await this.prisma.webhookEndpoint.update({
      where: { id, tenantId },
      data: {
        secretEnc: this.secrets.seal(id, secret),
        previousSecretEnc: current.secretEnc,
        previousSecretExpiresAt,
      },
    });
    return { endpoint: toView(endpoint), secret, previousSecretExpiresAt };
  }

  async sendTest(tenantId: string, id: string) {
    const endpoint = await this.find(tenantId, id);
    assertActive(endpoint);
    const delivery = await this.prisma.withTransaction((tx) => this.outbox.test(tx, tenantId, id));
    return this.deliveries.view(tenantId, delivery.id);
  }

  private async acceptUrl(caller: Principal, input: string): Promise<string> {
    const url = await this.policy.validate(input);
    if (caller.isDemo && url !== (await this.testReceiver.get(caller.tenantId)).url) {
      throw new ProblemException(
        'demo-restricted',
        'In the demo, webhooks can only go to the test receiver of the workspace.',
      );
    }
    return url;
  }

  private newSecret(): string {
    return newWebhookSecret((length) => this.random.bytes(length));
  }

  private async find(tenantId: string, id: string): Promise<WebhookEndpoint> {
    const endpoint = await this.prisma.webhookEndpoint.findFirst({ where: { id, tenantId } });
    if (!endpoint) throw notFound('The webhook endpoint');
    return endpoint;
  }
}

function toView(endpoint: WebhookEndpoint) {
  const { id, url, description, events, active, disabledReason, createdAt, updatedAt } = endpoint;
  return { id, url, description, events, active, disabledReason, createdAt, updatedAt };
}
