import { Injectable } from '@nestjs/common';
import { decodeCursor, olderThan, timeAndId, toPage } from '../common/cursor.js';
import { PrismaService } from '../database/prisma.service.js';
import type { FailureCategory, InsightState, InsightType } from '../generated/prisma/enums.js';
import { ShipmentViews } from '../shipments/shipment-views.service.js';
import { toInsightView } from './insight-view.js';

export interface InsightQuery {
  state: InsightState;
  carrier?: string;
  category?: FailureCategory;
  limit: number;
  cursor?: string;
}

@Injectable()
export class InsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly shipmentViews: ShipmentViews,
  ) {}

  async list(tenantId: string, type: InsightType, query: InsightQuery) {
    const { limit, cursor, ...rest } = query;
    const filters = { type, ...rest };
    const after = decodeCursor(cursor, filters, timeAndId);
    const rows = await this.prisma.shipmentInsight.findMany({
      where: {
        tenantId,
        type,
        state: query.state,
        category: query.category,
        ...(query.carrier ? { shipment: { carrierCode: query.carrier } } : {}),
        ...olderThan('detectedAt', after),
      },
      include: { shipment: true },
      orderBy: [{ detectedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const views = await this.shipmentViews.of(
      tenantId,
      rows.map((row) => row.shipment),
    );
    return toPage(
      rows,
      limit,
      filters,
      (row) => [row.detectedAt.toISOString(), row.id],
      (visible) =>
        visible.map((row, index) => ({ insight: toInsightView(row), shipment: views[index]! })),
    );
  }
}
