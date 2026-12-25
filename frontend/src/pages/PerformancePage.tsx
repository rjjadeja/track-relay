import { useQuery } from '@tanstack/react-query';
import { queries } from '../api/queries';
import type { CarrierPerformance } from '../api/types';
import { PageHeader } from '../components/PageHeader';
import { EmptyState, QueryView } from '../components/States';
import { DateTime } from '../components/Time';
import { formatCount, formatHours, formatPercent } from '../lib/format';
import { useFilters } from '../lib/useFilters';
import { WeeklyChart } from './insights/WeeklyChart';

const PERIODS = [7, 30, 90] as const;

function Rate({ value }: { value: number | null }) {
  return (
    <span className="rate">
      <span className="rate-bar" aria-hidden="true">
        <span style={{ width: `${(value ?? 0) * 100}%` }} />
      </span>
      {formatPercent(value)}
    </span>
  );
}

function CarrierRow({ row }: { row: CarrierPerformance }) {
  return (
    <tr>
      <th scope="row">{row.carrier.name}</th>
      <td data-label="Shipments" className="number">
        {formatCount(row.shipments)}
      </td>
      <td data-label="On the way" className="number">
        {formatCount(row.inProgress)}
      </td>
      <td data-label="Delivered" className="number">
        {formatCount(row.delivered)}
      </td>
      <td data-label="Returned" className="number">
        {formatCount(row.returned)}
      </td>
      <td data-label="Delivered rate">
        <Rate value={row.deliveredRate} />
      </td>
      <td data-label="Failed attempt rate">
        <Rate value={row.failedAttemptRate} />
      </td>
      <td data-label="Median transit" className="number">
        {formatHours(row.medianTransitHours)}
      </td>
      <td data-label="95th percentile" className="number">
        {formatHours(row.p95TransitHours)}
      </td>
      <td data-label="Stuck now" className="number">
        {formatCount(row.openStuck)}
      </td>
    </tr>
  );
}

export function PerformancePage() {
  const { values, set } = useFilters(['period']);
  const period = PERIODS.find((days) => String(days) === values.period) ?? 30;
  const report = useQuery(queries.performance(period));
  return (
    <>
      <PageHeader
        title="Carrier performance"
        actions={
          <div className="segmented" role="group" aria-label="Period">
            {PERIODS.map((days) => (
              <button
                key={days}
                type="button"
                aria-pressed={days === period}
                onClick={() => {
                  set('period', days === 30 ? '' : String(days));
                }}
              >
                {days} days
              </button>
            ))}
          </div>
        }
      >
        Shipments registered in the last {period} days. Transit runs from pick up to delivery, in
        journey time.
      </PageHeader>
      <QueryView query={report}>
        {(data) => {
          const active = data.carriers.filter((row) => row.shipments > 0);
          if (active.length === 0) {
            return (
              <section className="panel">
                <EmptyState title="No shipments in this period">
                  <p>Choose a longer period, or register shipments first.</p>
                </EmptyState>
              </section>
            );
          }
          return (
            <>
              <section className="panel" aria-label="Comparison">
                <div className="table-scroll">
                  <table className="data stack">
                    <caption className="visually-hidden">Carriers compared</caption>
                    <thead>
                      <tr>
                        <th scope="col">Carrier</th>
                        <th scope="col" className="number">
                          Shipments
                        </th>
                        <th scope="col" className="number">
                          On the way
                        </th>
                        <th scope="col" className="number">
                          Delivered
                        </th>
                        <th scope="col" className="number">
                          Returned
                        </th>
                        <th scope="col">Delivered rate</th>
                        <th scope="col">Failed attempt rate</th>
                        <th scope="col" className="number">
                          Median transit
                        </th>
                        <th scope="col" className="number">
                          95th percentile
                        </th>
                        <th scope="col" className="number">
                          Stuck now
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {active.map((row) => (
                        <CarrierRow key={row.carrier.code} row={row} />
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
              <div className="weekly-grid">
                {active.map((row) => (
                  <WeeklyChart key={row.carrier.code} row={row} />
                ))}
              </div>
              <p className="footnote">
                Delivered rate is delivered out of delivered and returned. Calculated{' '}
                <DateTime iso={data.generatedAt} />.
              </p>
            </>
          );
        }}
      </QueryView>
    </>
  );
}
