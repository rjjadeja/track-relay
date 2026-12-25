import { Injectable } from '@nestjs/common';
import { addSeconds, Clock } from '../common/clock.js';
import { PrismaService } from '../database/prisma.service.js';
import { QueueService } from '../database/queue.service.js';
import type { ShipmentInsight, StatusMapping } from '../generated/prisma/client.js';
import { explainFailure } from '../insights/failure-classifier.js';
import type { FailureDetails } from '../insights/insight-sync.service.js';
import type { StuckDetails } from '../insights/stuck-detector.service.js';
import { phraseKey } from '../normalisation/text.js';
import { AskOutcome, LlmGateway } from './llm-gateway.service.js';
import { maskText } from './mask.js';
import { FAILURE_CLASSIFICATION, STATUS_MAPPING, STUCK_EXPLANATION } from './purposes.js';

const MAPPING_THRESHOLD = 0.8;
const FAILURE_THRESHOLD = 0.6;
const LEASE_SECONDS = 60;
const LONGEST_WAIT_MINUTES = 60;
const MAX_INVALID_ANSWERS = 5;
const LIMIT_PER_PASS = 50;
const HOUR = 3600;

type Table = 'statusMapping' | 'shipmentInsight';
interface PendingRow {
  id: string;
  aiFailures: number;
}

/** Works through the rows that wait for the language model, mappings first. */
@Injectable()
export class AiSweep {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: LlmGateway,
    private readonly queue: QueueService,
    private readonly clock: Clock,
  ) {}

  async run(): Promise<void> {
    if (this.gateway.mode === 'FALLBACK') return;
    for (let count = 0; count < LIMIT_PER_PASS; count += 1) {
      const outcome = await this.next();
      // Without a free call the other rows would only wait as well.
      if (!outcome || (outcome.kind === 'unavailable' && !outcome.called)) return;
    }
  }

  /** After a start with a provider nothing has to wait for an old retry time. */
  async makeAllDue(): Promise<void> {
    if (this.gateway.mode === 'FALLBACK') return;
    const change = {
      where: { aiState: 'PENDING' },
      data: { aiNextAttemptAt: this.clock.now() },
    } as const;
    await this.prisma.statusMapping.updateMany(change);
    await this.prisma.shipmentInsight.updateMany(change);
  }

  private async next(): Promise<AskOutcome<unknown> | undefined> {
    const mapping = await this.claimMapping();
    if (mapping) return this.askForMapping(mapping);
    const insight = await this.claimInsight();
    if (!insight) return undefined;
    return insight.type === 'STUCK'
      ? this.askForExplanation(insight)
      : this.askForCategory(insight);
  }

  private async claimMapping(): Promise<StatusMapping | null> {
    const now = this.clock.now();
    const [row] = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE status_mapping SET ai_next_attempt_at = ${addSeconds(now, LEASE_SECONDS)}::timestamptz
       WHERE id = (SELECT id FROM status_mapping
                    WHERE ai_state = 'PENDING' AND ai_next_attempt_at <= ${now}::timestamptz
                    ORDER BY ai_next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id`;
    return row ? this.prisma.statusMapping.findUnique({ where: { id: row.id } }) : null;
  }

  private async claimInsight(): Promise<ShipmentInsight | null> {
    const now = this.clock.now();
    const [row] = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE shipment_insight SET ai_next_attempt_at = ${addSeconds(now, LEASE_SECONDS)}::timestamptz
       WHERE id = (SELECT id FROM shipment_insight
                    WHERE ai_state = 'PENDING' AND ai_next_attempt_at <= ${now}::timestamptz
                    ORDER BY ai_next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id`;
    return row ? this.prisma.shipmentInsight.findUnique({ where: { id: row.id } }) : null;
  }

  private async askForMapping(mapping: StatusMapping) {
    const outcome = await this.gateway.ask(STATUS_MAPPING, { phrase: maskText(mapping.phraseKey) });
    if (outcome.kind !== 'answer') {
      await this.postpone('statusMapping', mapping, outcome);
      return outcome;
    }
    const { status, confidence } = outcome.value;
    const isSure = confidence >= MAPPING_THRESHOLD && status !== 'UNKNOWN';
    await this.prisma.withTransaction(async (tx) => {
      // A person may have decided in the meantime. Then the answer is dropped.
      const { count } = await tx.statusMapping.updateMany({
        where: { id: mapping.id, aiState: 'PENDING' },
        data: {
          confidence,
          aiNextAttemptAt: null,
          ...(isSure
            ? { canonicalStatus: status, aiState: 'RESOLVED', version: { increment: 1 } }
            : { suggestedStatus: status === 'UNKNOWN' ? null : status, aiState: 'LOW_CONFIDENCE' }),
        },
      });
      if (count > 0 && isSure) {
        await this.queue.send('mapping-reapply', { mappingId: mapping.id }, { tx });
      }
    });
    return outcome;
  }

  private async askForCategory(insight: ShipmentInsight) {
    const details = insight.details as unknown as FailureDetails;
    const remark = maskText(details.remark ?? '');
    const outcome = await this.gateway.ask(FAILURE_CLASSIFICATION, { remark });
    if (outcome.kind !== 'answer') {
      await this.postpone('shipmentInsight', insight, outcome);
      return outcome;
    }
    const { category, confidence } = outcome.value;
    await this.prisma.shipmentInsight.updateMany({
      where: { id: insight.id, aiState: 'PENDING' },
      data: {
        aiNextAttemptAt: null,
        ...(confidence >= FAILURE_THRESHOLD
          ? {
              category,
              aiState: 'RESOLVED',
              explanation: explainFailure(category, details.attemptNumber),
              explanationSource: 'AI',
            }
          : { aiState: 'LOW_CONFIDENCE' }),
      },
    });
    return outcome;
  }

  private async askForExplanation(insight: ShipmentInsight) {
    const details = insight.details as unknown as StuckDetails;
    const event = await this.prisma.trackingEvent.findUnique({
      where: { id: insight.anchorEventId },
      select: { rawStatus: true },
    });
    const outcome = await this.gateway.ask(STUCK_EXPLANATION, {
      status: details.status,
      lastPhrase: maskText(phraseKey(event?.rawStatus ?? '')),
      silenceHours: Math.floor(details.silenceSeconds / HOUR),
      thresholdHours: Math.round(details.thresholdSeconds / HOUR),
    });
    if (outcome.kind !== 'answer') {
      await this.postpone('shipmentInsight', insight, outcome);
      return outcome;
    }
    await this.prisma.shipmentInsight.updateMany({
      where: { id: insight.id, aiState: 'PENDING', state: 'OPEN' },
      data: {
        explanation: outcome.value.explanation,
        explanationSource: 'AI',
        aiState: 'RESOLVED',
        aiNextAttemptAt: null,
      },
    });
    return outcome;
  }

  /** The row keeps waiting. Only real calls make the wait longer. */
  private async postpone(
    table: Table,
    row: PendingRow,
    outcome: Exclude<AskOutcome<unknown>, { kind: 'answer' }>,
  ): Promise<void> {
    const wasCalled = outcome.kind === 'invalid' || outcome.called;
    const aiFailures = row.aiFailures + (wasCalled ? 1 : 0);
    const givesUp = outcome.kind === 'invalid' && aiFailures >= MAX_INVALID_ANSWERS;
    const minutes = Math.min(2 ** aiFailures, LONGEST_WAIT_MINUTES);
    const change = {
      where: { id: row.id, aiState: 'PENDING' as const },
      data: givesUp
        ? { aiFailures, aiState: 'LOW_CONFIDENCE' as const, aiNextAttemptAt: null }
        : { aiFailures, aiNextAttemptAt: addSeconds(this.clock.now(), minutes * 60) },
    };
    if (table === 'statusMapping') await this.prisma.statusMapping.updateMany(change);
    else await this.prisma.shipmentInsight.updateMany(change);
  }
}
