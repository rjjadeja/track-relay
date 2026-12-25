import { Injectable, OnModuleInit } from '@nestjs/common';
import { CarrierAdapter, CarrierError, RawTrackingResult } from '../carriers/adapter.js';
import { CarrierAccountsService } from '../carriers/carrier-accounts.service.js';
import { CarrierRegistry } from '../carriers/registry.js';
import { addSeconds, Clock } from '../common/clock.js';
import { newId } from '../common/ids.js';
import { notFound, ProblemException } from '../common/problem.js';
import { trackingNumber } from '../common/tracking-number.js';
import { PrismaService } from '../database/prisma.service.js';
import { QueueService } from '../database/queue.service.js';
import type { RawPayload } from '../generated/prisma/client.js';
import { parseJsonBody } from '../http/body.js';
import { describeSkipped, IngestionService } from './ingestion.service.js';
import { removePersonalFields } from './personal-fields.js';

const MAX_ATTEMPTS = 6;
const OVERDUE_SECONDS = 60;
const SWEEP_LIMIT = 200;

@Injectable()
export class InboundWebhooks implements OnModuleInit {
  private readonly dummyCredentials: Record<string, string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly registry: CarrierRegistry,
    private readonly accounts: CarrierAccountsService,
    private readonly ingestion: IngestionService,
    private readonly clock: Clock,
  ) {
    const secret = `whsec_${Buffer.alloc(32).toString('base64')}`;
    this.dummyCredentials = Object.fromEntries(
      registry.all().map(({ meta }) => [meta.webhookSecretField ?? '', secret]),
    );
  }

  onModuleInit(): void {
    this.queue.handle('ingest-webhook', ({ payloadId }) => this.process(payloadId));
  }

  /** Verifies the exact bytes, stores the payload and leaves the work to the queue. */
  async receive(slug: string, key: string, headers: Record<string, string>, body: Buffer) {
    const adapter = this.registry.findBySlug(slug);
    if (!adapter?.verifyWebhook || !adapter.parseWebhook) throw notFound('The carrier');
    const account = await this.accounts.findByInboundKey(adapter.code, key);
    // The check also runs for an unknown key, so the answer time does not reveal it.
    const credentials = account ? this.accounts.credentialsOf(account) : this.dummyCredentials;
    const valid = adapter.verifyWebhook(headers, body, credentials);
    if (!account || !valid) {
      throw new ProblemException('invalid-signature', 'The webhook could not be verified.');
    }
    const payload = parseJsonBody(body);
    if (payload === null || typeof payload !== 'object') {
      throw new ProblemException('malformed-body', 'The webhook must be a JSON object.');
    }
    const payloadId = newId();
    await this.prisma.withTransaction(async (tx) => {
      await tx.rawPayload.create({
        data: {
          id: payloadId,
          tenantId: account.tenantId,
          carrierCode: adapter.code,
          source: 'WEBHOOK',
          payload: removePersonalFields(payload),
          state: 'PENDING',
          receivedAt: this.clock.now(),
        },
      });
      await this.queue.send('ingest-webhook', { payloadId }, { tx });
    });
    return { received: true as const };
  }

  async process(payloadId: string): Promise<void> {
    const payload = await this.prisma.rawPayload.findFirst({
      where: { id: payloadId, state: 'PENDING' },
    });
    if (!payload) return;
    try {
      const adapter = this.registry.get(payload.carrierCode);
      const { matched, skipped } = await this.ingestAll(payload, parse(adapter, payload.payload));
      await this.finish(payload, matched ? 'PROCESSED' : 'IGNORED', describeSkipped(skipped));
    } catch (error) {
      const attempts = payload.attempts + 1;
      const message = error instanceof Error ? error.message.slice(0, 300) : 'Unknown error';
      if (error instanceof CarrierError || attempts >= MAX_ATTEMPTS) {
        await this.finish(payload, 'FAILED', message);
        return;
      }
      await this.prisma.rawPayload.update({
        where: { id: payload.id },
        data: { attempts, error: message },
      });
      throw error;
    }
  }

  /** Second line of defence: payloads whose job was lost are queued again. */
  async requeueOverdue(): Promise<void> {
    const overdue = await this.prisma.rawPayload.findMany({
      where: {
        state: 'PENDING',
        receivedAt: { lt: addSeconds(this.clock.now(), -OVERDUE_SECONDS) },
      },
      orderBy: { receivedAt: 'asc' },
      take: SWEEP_LIMIT,
      select: { id: true },
    });
    for (const { id } of overdue) await this.queue.send('ingest-webhook', { payloadId: id });
  }

  private async ingestAll(payload: RawPayload, results: RawTrackingResult[]) {
    const skipped: string[] = [];
    let matched = false;
    for (const result of results) {
      const number = trackingNumber.safeParse(result.trackingNumber);
      if (!number.success) continue;
      const shipment = await this.prisma.shipment.findUnique({
        where: {
          tenantId_carrierCode_trackingNumber: {
            tenantId: payload.tenantId,
            carrierCode: payload.carrierCode,
            trackingNumber: number.data,
          },
        },
      });
      if (!shipment) continue;
      matched = true;
      const outcome = await this.ingestion.ingest(shipment, result, {
        source: 'WEBHOOK',
        rawPayloadId: payload.id,
      });
      skipped.push(...outcome.skipped);
    }
    return { matched, skipped };
  }

  private async finish(
    payload: RawPayload,
    state: 'PROCESSED' | 'IGNORED' | 'FAILED',
    error: string | null,
  ): Promise<void> {
    await this.prisma.rawPayload.updateMany({
      where: { id: payload.id },
      data: { state, error, attempts: payload.attempts + 1, processedAt: this.clock.now() },
    });
  }
}

function parse(adapter: CarrierAdapter, body: unknown): RawTrackingResult[] {
  return adapter.parseWebhook?.(body) ?? [];
}
