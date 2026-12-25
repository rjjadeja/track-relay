import { Injectable, OnModuleInit } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { decodeCursor, toPage } from '../common/cursor.js';
import { PrismaService } from '../database/prisma.service.js';
import { phraseKey } from '../normalisation/text.js';
import type { CarrierAdapter } from './adapter.js';
import { codeKey } from './carrier-accounts.service.js';
import { CarrierRegistry } from './registry.js';

const HEALTH = { CLOSED: 'OPERATIONAL', OPEN: 'PAUSED', HALF_OPEN: 'RECOVERING' } as const;
const SELECT_CONFIDENCE = 0.5;
const SELECT_LEAD = 0.2;

export interface Candidate {
  carrier: { code: string; name: string };
  confidence: number;
  configured: boolean;
}

@Injectable()
export class CarriersService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: CarrierRegistry,
    private readonly clock: Clock,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.synchronise();
  }

  /** Writes the registry to the database, so that the adapter files stay the only source. */
  async synchronise(): Promise<void> {
    const now = this.clock.now();
    for (const { code, meta } of this.registry.all()) {
      const values = { name: meta.name, hookSlug: meta.hookSlug, availability: meta.availability };
      await this.prisma.carrier.upsert({
        where: { code },
        create: { code, ...values, createdAt: now },
        update: values,
      });
      await this.prisma.carrierRuntime.createMany({
        data: { carrierCode: code, updatedAt: now },
        skipDuplicates: true,
      });
      const rules = Object.entries(meta.statusRules).map(([text, canonicalStatus]) => ({
        carrierCode: code,
        phraseKey: phraseKey(text),
        canonicalStatus,
      }));
      await this.prisma.withTransaction(async (tx) => {
        await tx.carrierStatusRule.deleteMany({ where: { carrierCode: code } });
        await tx.carrierStatusRule.createMany({ data: rules, skipDuplicates: true });
      });
    }
  }

  async list(tenantId: string, query: { limit: number; cursor?: string }) {
    const after = decodeCursor(query.cursor, {}, codeKey);
    const configured = await this.configuredCodes(tenantId);
    const runtimes = new Map(
      (await this.prisma.carrierRuntime.findMany()).map((row) => [row.carrierCode, row]),
    );
    const adapters = this.registry
      .all()
      .filter((adapter) => after === undefined || adapter.code > after[0])
      .slice(0, query.limit + 1);
    return toPage(
      adapters,
      query.limit,
      {},
      (adapter) => [adapter.code],
      (visible) =>
        visible.map(({ code, meta, capabilities }) => {
          const circuit = runtimes.get(code)?.circuit ?? 'CLOSED';
          return {
            code,
            name: meta.name,
            availability: meta.availability,
            configured: configured.has(code),
            capabilities,
            credentialFields: meta.credentialFields,
            documentationUrl: meta.documentationUrl,
            health: HEALTH[circuit],
            pausedUntil: circuit === 'OPEN' ? (runtimes.get(code)?.openUntil ?? null) : null,
          };
        }),
    );
  }

  /** Ranks the carriers for a number and selects one when it clearly leads. */
  async detect(tenantId: string, trackingNumber: string) {
    const configured = await this.configuredCodes(tenantId);
    return { trackingNumber, ...this.rank(trackingNumber, configured) };
  }

  rank(trackingNumber: string, configured: Set<string>) {
    const candidates = this.registry
      .all()
      .map((adapter) => toCandidate(adapter, trackingNumber, configured))
      .filter((candidate) => candidate.confidence > 0)
      .sort((left, right) => right.confidence - left.confidence);
    const [best, second] = candidates.filter((candidate) => candidate.configured);
    // Rounded, because 0.7 - 0.5 is slightly less than 0.2 in binary.
    const lead = Number(((best?.confidence ?? 0) - (second?.confidence ?? 0)).toFixed(6));
    const isClear = best && best.confidence >= SELECT_CONFIDENCE && lead >= SELECT_LEAD;
    return { candidates, selected: isClear ? best.carrier : null };
  }

  /** Codes of the carriers that this workspace can track with now. */
  async configuredCodes(tenantId: string): Promise<Set<string>> {
    const accounts = await this.prisma.carrierAccount.findMany({
      where: { tenantId, status: 'ACTIVE' },
      select: { carrierCode: true },
    });
    return new Set(accounts.map((account) => account.carrierCode));
  }
}

function toCandidate(
  adapter: CarrierAdapter,
  trackingNumber: string,
  configured: Set<string>,
): Candidate {
  const { code, meta } = adapter;
  return {
    carrier: { code, name: meta.name },
    confidence: adapter.detect(trackingNumber),
    configured: configured.has(code),
  };
}
