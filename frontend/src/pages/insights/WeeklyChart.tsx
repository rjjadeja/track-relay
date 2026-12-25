import type { CarrierPerformance } from '../../api/types';
import { formatHours } from '../../lib/format';

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

type Week = CarrierPerformance['weekly'][number];

function Bars({
  title,
  weeks,
  value,
  text,
}: {
  title: string;
  weeks: Week[];
  value: (week: Week) => number | null;
  text: (week: Week) => string;
}) {
  const top = Math.max(...weeks.map((week) => value(week) ?? 0), 1);
  return (
    <figure className="bars">
      <figcaption>{title}</figcaption>
      <ol>
        {weeks.map((week) => {
          const amount = value(week);
          const label = day.format(new Date(week.weekStart));
          return (
            <li
              key={week.weekStart}
              aria-label={`Week of ${label}: ${text(week)}`}
              title={`Week of ${label}: ${week.shipments} registered, ${week.delivered} delivered`}
            >
              <span className="bar-value">{text(week)}</span>
              <span className="bar" style={{ height: `${((amount ?? 0) / top) * 100}%` }} />
              <span className="bar-label">{label}</span>
            </li>
          );
        })}
      </ol>
    </figure>
  );
}

/** Two charts with their own scale, because counts and hours do not share an axis. */
export function WeeklyChart({ row }: { row: CarrierPerformance }) {
  return (
    <section className="panel" aria-label={`${row.carrier.name} by week`}>
      <header>
        <h2>{row.carrier.name} by week</h2>
        <p>Weeks start on Monday, UTC</p>
      </header>
      {row.weekly.length === 0 ? (
        <p className="panel-body muted">No full week yet.</p>
      ) : (
        <div className="bars-pair">
          <Bars
            title="Shipments registered"
            weeks={row.weekly}
            value={(week) => week.shipments}
            text={(week) => String(week.shipments)}
          />
          <Bars
            title="Median transit time"
            weeks={row.weekly}
            value={(week) => week.medianTransitHours}
            text={(week) => formatHours(week.medianTransitHours)}
          />
        </div>
      )}
    </section>
  );
}
