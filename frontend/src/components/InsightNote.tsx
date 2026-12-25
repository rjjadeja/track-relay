import type { Insight } from '../api/types';
import { formatDuration } from '../lib/format';
import { ACTION_LABEL, FAILURE_LABEL } from '../lib/status';

const SOURCE_NOTE: Record<Insight['explanationSource'], string | null> = {
  TEMPLATE: null,
  RULE: null,
  AI: 'Written by the language model',
};

/** Silence against the limit for this carrier and status. A shared scale keeps rows comparable. */
export function SilenceMeter({
  silence,
  limit,
  scale,
}: {
  silence: number;
  limit: number;
  scale: number;
}) {
  const share = (seconds: number) => `${(Math.min(seconds, scale) / Math.max(scale, 1)) * 100}%`;
  const over = Math.max(0, silence - limit);
  return (
    <span className="silence">
      <span className="silence-bar" aria-hidden="true">
        <span style={{ width: share(Math.min(silence, limit)) }} />
        <span className="over" style={{ left: share(limit), width: share(over) }} />
        <i style={{ left: share(limit) }} />
      </span>
      <span className="two-line">
        <strong>{formatDuration(silence)} silent</strong>
        <small>limit {formatDuration(limit)}</small>
      </span>
    </span>
  );
}

export function InsightNote({ insight }: { insight: Insight }) {
  const failed = insight.type === 'FAILED_DELIVERY';
  return (
    <div className={failed ? 'insight warn' : 'insight alert'}>
      <h3>
        {failed ? 'Failed delivery' : 'Stuck'}
        {insight.category && `: ${FAILURE_LABEL[insight.category].toLowerCase()}`}
        {insight.state === 'RESOLVED' && <span className="tag">Resolved</span>}
      </h3>
      <p>{failed && insight.remark ? `“${insight.remark}”` : insight.explanation}</p>
      {insight.suggestedAction && (
        <p>
          <strong>Next step:</strong> {ACTION_LABEL[insight.suggestedAction]}
        </p>
      )}
      {insight.classificationPending && <small>Waiting for the language model</small>}
      {SOURCE_NOTE[insight.explanationSource] && (
        <small>{SOURCE_NOTE[insight.explanationSource]}</small>
      )}
    </div>
  );
}
