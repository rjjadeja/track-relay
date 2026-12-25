import { Injectable } from '@nestjs/common';
import { CarrierRegistry } from '../carriers/registry.js';
import { Clock } from '../common/clock.js';
import { decodeCursor, olderThan, timeAndId, toPage } from '../common/cursor.js';
import { notFound } from '../common/problem.js';
import type { CanonicalStatus } from '../common/status.js';
import { PrismaService, Tx } from '../database/prisma.service.js';
import { QueueService } from '../database/queue.service.js';
import type { StatusMapping } from '../generated/prisma/client.js';
import type { MappingSource } from '../generated/prisma/enums.js';
import type { UserPrincipal } from '../http/request-context.js';

export interface MappingFilters {
  reviewed?: boolean;
  carrier?: string;
  status?: CanonicalStatus;
  source?: MappingSource;
}

type MappingRow = StatusMapping & { reviewer: { name: string } | null; _count: { events: number } };

const DETAILS = {
  reviewer: { select: { name: true } },
  _count: { select: { events: true } },
} as const;

@Injectable()
export class StatusMappingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly registry: CarrierRegistry,
    private readonly clock: Clock,
  ) {}

  async list(
    tenantId: string,
    { limit, cursor, ...filters }: MappingFilters & { limit: number; cursor?: string },
  ) {
    const after = decodeCursor(cursor, { ...filters }, timeAndId);
    const rows = await this.prisma.statusMapping.findMany({
      where: {
        tenantId,
        reviewed: filters.reviewed,
        carrierCode: filters.carrier,
        canonicalStatus: filters.status,
        source: filters.source,
        ...olderThan('createdAt', after),
      },
      include: DETAILS,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    return toPage(
      rows,
      limit,
      { ...filters },
      (row) => [row.createdAt.toISOString(), row.id],
      (all) => all.map((row) => this.toView(row)),
    );
  }

  /** Corrects or confirms a mapping. Past events follow in the background. */
  async update(caller: UserPrincipal, id: string, status: CanonicalStatus) {
    return this.prisma.withTransaction(async (tx) => {
      const mapping = await this.lock(tx, caller.tenantId, id);
      const changes = mapping.canonicalStatus !== status;
      const updated = await tx.statusMapping.update({
        where: { id },
        data: {
          canonicalStatus: status,
          suggestedStatus: null,
          source: 'HUMAN',
          confidence: 1,
          reviewed: true,
          reviewedBy: caller.userId,
          reviewedAt: this.clock.now(),
          aiState: 'NOT_NEEDED',
          aiNextAttemptAt: null,
          ...(changes ? { version: { increment: 1 } } : {}),
        },
        include: DETAILS,
      });
      const affectedEvents = changes
        ? await tx.trackingEvent.count({
            where: { mappingId: id, canonicalStatus: { not: status } },
          })
        : 0;
      if (changes) await this.queue.send('mapping-reapply', { mappingId: id }, { tx });
      return {
        mapping: this.toView(updated),
        affectedEvents,
        reapply: changes ? 'QUEUED' : 'NOT_NEEDED',
      };
    });
  }

  private async lock(tx: Tx, tenantId: string, id: string): Promise<StatusMapping> {
    await tx.$queryRaw`SELECT id FROM status_mapping WHERE id = ${id}::uuid FOR UPDATE`;
    const mapping = await tx.statusMapping.findFirst({ where: { id, tenantId } });
    if (!mapping) throw notFound('The status mapping');
    return mapping;
  }

  private toView(row: MappingRow) {
    return {
      id: row.id,
      carrier: this.registry.refOf(row.carrierCode),
      phrase: row.phraseKey,
      example: row.example,
      status: row.canonicalStatus,
      suggestedStatus: row.suggestedStatus,
      source: row.source,
      confidence: row.confidence.toNumber(),
      reviewed: row.reviewed,
      aiState: row.aiState,
      occurrences: row._count.events,
      reviewedBy: row.reviewer?.name ?? null,
      reviewedAt: row.reviewedAt,
      createdAt: row.createdAt,
    };
  }
}
