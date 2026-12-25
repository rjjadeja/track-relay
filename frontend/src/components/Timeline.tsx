import { useState } from 'react';
import type { TrackingEvent } from '../api/types';
import { formatConfidence } from '../lib/format';
import { arrivedLate, newestFirst } from '../lib/journey';
import { MAPPING_SOURCE } from '../lib/status';
import { RawPayloadDialog } from './RawPayloadDialog';
import { StatusText } from './Status';
import { DateTime } from './Time';

const SOURCE_LABEL = { POLL: 'Polling', WEBHOOK: 'Webhook' };

export function Timeline({ shipmentId, events }: { shipmentId: string; events: TrackingEvent[] }) {
  const [raw, setRaw] = useState<TrackingEvent | null>(null);
  const late = arrivedLate(events);
  return (
    <>
      <ol className="timeline" aria-label="Events, newest first">
        {newestFirst(events).map((event) => {
          const mapping = MAPPING_SOURCE[event.mapping.source];
          return (
            <li key={event.id} data-status={event.status}>
              <div className="when">
                <DateTime iso={event.eventTime} seconds />
              </div>
              <div className="what">
                <StatusText status={event.status} />
                {late.has(event.id) && (
                  <span
                    className="tag"
                    title="It was reported after a newer event and put in its right place."
                  >
                    Arrived late
                  </span>
                )}
                {event.location && <span className="place">{event.location}</span>}
                {event.remark && <p className="remark">“{event.remark}”</p>}
              </div>
              <div className="origin">
                <code>{event.rawStatus}</code>
                <small>
                  <span title={mapping.help}>
                    {mapping.label}
                    {event.mapping.source === 'AI' &&
                      ` ${formatConfidence(event.mapping.confidence)}`}
                  </span>
                  <span>{SOURCE_LABEL[event.source]}</span>
                  <button
                    type="button"
                    className="link"
                    aria-label={`Show the carrier data of ${event.rawStatus}`}
                    onClick={() => {
                      setRaw(event);
                    }}
                  >
                    Carrier data
                  </button>
                </small>
              </div>
            </li>
          );
        })}
      </ol>
      {raw && (
        <RawPayloadDialog
          shipmentId={shipmentId}
          event={raw}
          onClose={() => {
            setRaw(null);
          }}
        />
      )}
    </>
  );
}
