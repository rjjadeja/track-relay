import type { ShipmentInsight } from '../generated/prisma/client.js';
import { SUGGESTED_ACTIONS } from './failure-classifier.js';
import type { FailureDetails } from './insight-sync.service.js';
import type { StuckDetails } from './stuck-detector.service.js';

export function toInsightView(insight: ShipmentInsight) {
  const isStuck = insight.type === 'STUCK';
  const stuck = isStuck ? (insight.details as unknown as StuckDetails) : undefined;
  const failure = isStuck ? undefined : (insight.details as unknown as FailureDetails);
  return {
    id: insight.id,
    type: insight.type,
    state: insight.state,
    detectedAt: insight.detectedAt,
    resolvedAt: insight.resolvedAt,
    explanation: insight.explanation,
    explanationSource: insight.explanationSource,
    silenceSeconds: stuck?.silenceSeconds ?? null,
    thresholdSeconds: stuck?.thresholdSeconds ?? null,
    remark: failure?.remark ?? null,
    category: insight.category,
    suggestedAction: insight.category ? SUGGESTED_ACTIONS[insight.category] : null,
    classificationPending: !isStuck && insight.aiState === 'PENDING',
  };
}
