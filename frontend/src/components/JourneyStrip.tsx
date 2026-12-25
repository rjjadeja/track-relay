import type { TrackingEvent } from '../api/types';
import { formatDuration } from '../lib/format';
import { journeyLegs } from '../lib/journey';
import { STATUS_LABEL } from '../lib/status';
import { useNow } from '../lib/useNow';
import { StatusMark } from './Status';

/** Where the time went: one block per status, as wide as its share of the journey. */
export function JourneyStrip({
  events,
  timeScale,
}: {
  events: TrackingEvent[];
  timeScale: number;
}) {
  const now = useNow();
  const legs = journeyLegs(events, timeScale, now);
  if (legs.length === 0) return null;
  const total = legs.reduce((sum, leg) => sum + leg.seconds, 0);
  return (
    <figure className="journey-strip">
      <figcaption>
        Time per status, {formatDuration(total)} in total
        {timeScale > 1 && ` of journey time (runs ${timeScale} times faster than the clock)`}
      </figcaption>
      <ol>
        {legs.map((leg) => (
          <li
            key={leg.id}
            data-status={leg.status}
            className={leg.open ? 'open' : ''}
            style={{ flexGrow: total === 0 ? 1 : Math.max(leg.seconds / total, 0.02) }}
          >
            <span className="strip-bar" aria-hidden="true" />
            <span className="strip-name">
              <StatusMark status={leg.status} />
              {STATUS_LABEL[leg.status]}
            </span>
            <span className="strip-time">
              {leg.seconds === 0 && !leg.open ? 'Journey ends' : formatDuration(leg.seconds)}
              {leg.open && ' so far'}
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}
