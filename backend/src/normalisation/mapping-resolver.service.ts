import { Injectable } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { newId } from '../common/ids.js';
import type { CanonicalStatus } from '../common/status.js';
import { PrismaService, Tx } from '../database/prisma.service.js';
import { matchKeywordRule } from './keyword-rules.js';

/**
 * Finds or creates the mapping of every phrase of a payload: workspace mapping, exact carrier
 * rule, keyword rule, otherwise `UNKNOWN` and pending for the language model.
 */
@Injectable()
export class MappingResolver {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  /** `phrases` maps a phrase key to the raw text it was made from. Returns mapping ids by key. */
  async resolve(
    tenantId: string,
    carrierCode: string,
    phrases: Map<string, string>,
  ): Promise<Map<string, string>> {
    const known = await this.find(tenantId, carrierCode, [...phrases.keys()]);
    const missing = [...phrases.keys()].filter((key) => !known.has(key)).sort();
    if (missing.length === 0) return known;

    const rules = await this.prisma.carrierStatusRule.findMany({
      where: { carrierCode, phraseKey: { in: missing } },
    });
    const exact = new Map(rules.map((rule) => [rule.phraseKey, rule.canonicalStatus]));
    await this.prisma.statusMapping.createMany({
      data: missing.map((phraseKey) => ({
        id: newId(),
        tenantId,
        carrierCode,
        phraseKey,
        example: phrases.get(phraseKey)!,
        createdAt: this.clock.now(),
        ...this.classify(phraseKey, exact.get(phraseKey)),
      })),
      skipDuplicates: true,
    });
    return this.find(tenantId, carrierCode, [...phrases.keys()]);
  }

  /**
   * Reads the statuses under a shared lock. A correction needs an exclusive one, so an event is
   * either stored before the correction and found by its job, or stored with the new status.
   */
  async lockStatuses(tx: Tx, mappingIds: string[]): Promise<Map<string, CanonicalStatus>> {
    const rows = await tx.$queryRaw<{ id: string; canonical_status: CanonicalStatus }[]>`
      SELECT id, canonical_status FROM status_mapping
       WHERE id = ANY(${mappingIds}::uuid[]) ORDER BY id FOR SHARE`;
    return new Map(rows.map((row) => [row.id, row.canonical_status]));
  }

  private classify(phraseKey: string, exact: CanonicalStatus | undefined) {
    const byKeyword = exact ? null : matchKeywordRule(phraseKey).status;
    const status = exact ?? byKeyword;
    if (status) {
      return {
        canonicalStatus: status,
        source: 'RULE' as const,
        confidence: exact ? 1 : 0.9,
        reviewed: true,
        aiState: 'NOT_NEEDED' as const,
      };
    }
    return {
      canonicalStatus: 'UNKNOWN' as const,
      source: 'AI' as const,
      confidence: 0,
      reviewed: false,
      aiState: 'PENDING' as const,
      aiNextAttemptAt: this.clock.now(),
    };
  }

  private async find(tenantId: string, carrierCode: string, keys: string[]) {
    const rows = await this.prisma.statusMapping.findMany({
      where: { tenantId, carrierCode, phraseKey: { in: keys } },
      select: { id: true, phraseKey: true },
    });
    return new Map(rows.map((row) => [row.phraseKey, row.id]));
  }
}
