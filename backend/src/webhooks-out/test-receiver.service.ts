import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { decodeCursor, olderThan, timeAndId, toPage } from '../common/cursor.js';
import { newId } from '../common/ids.js';
import { notFound } from '../common/problem.js';
import { verifyWebhookSignature } from '../common/webhook-signature.js';
import { PrismaService } from '../database/prisma.service.js';
import type { TestReceiver } from '../generated/prisma/client.js';
import type { TestReceiverMode } from '../generated/prisma/enums.js';
import { parseJsonBody } from '../http/body.js';
import { cut } from '../normalisation/text.js';
import { EndpointSecrets } from './endpoint-secrets.service.js';

const KEPT_MESSAGES = 50;
const MAX_BODY = 16_384;
const FLAKY_FAILURES = 2;
const TIMEOUT_DELAY_MS = 15_000;

export interface TestAnswer {
  status: 200 | 500;
  delayMs: number;
}

/** A webhook target for people who do not run their own. */
@Injectable()
export class TestReceiverService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly secrets: EndpointSecrets,
    private readonly clock: Clock,
  ) {}

  async get(tenantId: string) {
    return this.toView(await this.prisma.testReceiver.findUniqueOrThrow({ where: { tenantId } }));
  }

  async setMode(tenantId: string, mode: TestReceiverMode) {
    return this.toView(
      await this.prisma.testReceiver.update({ where: { tenantId }, data: { mode } }),
    );
  }

  async messages(tenantId: string, query: { limit: number; cursor?: string }) {
    const after = decodeCursor(query.cursor, {}, timeAndId);
    const rows = await this.prisma.testReceiverMessage.findMany({
      where: { tenantId, ...olderThan('receivedAt', after) },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    return toPage(
      rows,
      query.limit,
      {},
      (row) => [row.receivedAt.toISOString(), row.id],
      (all) => all.map(({ tenantId: _tenantId, ...message }) => message),
    );
  }

  async receive(token: string, headers: Record<string, string>, body: Buffer): Promise<TestAnswer> {
    const receiver = await this.prisma.testReceiver.findUnique({ where: { token } });
    if (!receiver) throw notFound('The test receiver');
    parseJsonBody(body);
    const { tenantId, mode } = receiver;
    const webhookId = headers['webhook-id']?.slice(0, 100) ?? null;
    const earlier = await this.prisma.testReceiverMessage.count({ where: { tenantId, webhookId } });
    const fails = mode === 'FAIL' || (mode === 'FLAKY' && earlier < FLAKY_FAILURES);
    const status = fails ? 500 : 200;
    await this.prisma.testReceiverMessage.create({
      data: {
        id: newId(),
        tenantId,
        webhookId,
        signatureValid: await this.isSigned(receiver, headers, body),
        respondedWith: status,
        body: cut(body.toString('utf8').replaceAll('\u0000', ''), MAX_BODY),
        receivedAt: this.clock.now(),
      },
    });
    await this.removeOld(tenantId);
    return { status, delayMs: mode === 'TIMEOUT' ? TIMEOUT_DELAY_MS : 0 };
  }

  private async isSigned(receiver: TestReceiver, headers: Record<string, string>, body: Buffer) {
    const endpoints = await this.prisma.webhookEndpoint.findMany({
      where: { tenantId: receiver.tenantId, url: this.urlOf(receiver) },
    });
    const secrets = endpoints.flatMap((endpoint) => this.secrets.valid(endpoint));
    return verifyWebhookSignature(headers, body, secrets, this.clock.now());
  }

  private async removeOld(tenantId: string): Promise<void> {
    const old = await this.prisma.testReceiverMessage.findMany({
      where: { tenantId },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      skip: KEPT_MESSAGES,
      select: { id: true },
    });
    if (old.length === 0) return;
    await this.prisma.testReceiverMessage.deleteMany({
      where: { id: { in: old.map(({ id }) => id) } },
    });
  }

  private urlOf(receiver: TestReceiver): string {
    return `${this.config.publicApiUrl}/api/v1/test-receiver/${receiver.token}`;
  }

  private toView(receiver: TestReceiver) {
    return { url: this.urlOf(receiver), mode: receiver.mode };
  }
}
