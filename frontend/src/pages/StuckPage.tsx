import { useQuery } from '@tanstack/react-query';
import { queries } from '../api/queries';
import type { ShipmentInsight } from '../api/types';
import { FilterSelect } from '../components/Field';
import { SilenceMeter } from '../components/InsightNote';
import { PageHeader } from '../components/PageHeader';
import { Pager } from '../components/Pager';
import { ShipmentLink } from '../components/ShipmentTable';
import { EmptyState, QueryView } from '../components/States';
import { ShipmentStatus } from '../components/Status';
import { RelativeTime } from '../components/Time';
import { useCarrierOptions } from '../components/useCarrierOptions';
import { useFilters } from '../lib/useFilters';
import { usePager } from '../lib/usePager';
import { StateTabs } from './insights/StateTabs';

const longestSilence = (rows: ShipmentInsight[]) =>
  Math.max(...rows.map(({ insight }) => insight.silenceSeconds ?? 0));

export function StuckPage() {
  const { values, set, key } = useFilters(['state', 'carrier']);
  const state = values.state === 'RESOLVED' ? 'RESOLVED' : 'OPEN';
  const pager = usePager(key);
  const carriers = useCarrierOptions();
  const stuck = useQuery(
    queries.stuck({
      state,
      ...(values.carrier !== '' && { carrier: values.carrier }),
      ...(pager.cursor !== undefined && { cursor: pager.cursor }),
    }),
  );
  return (
    <>
      <PageHeader title="Stuck shipments">
        Silent for longer than 95 percent of shipments with the same carrier and status. Simulated
        journeys count in journey time.
      </PageHeader>
      <section className="panel" aria-label="Stuck shipments">
        <div className="filters">
          <StateTabs
            value={state}
            onValue={(next) => {
              set('state', next === 'OPEN' ? '' : next);
            }}
          />
          <FilterSelect
            label="Carrier"
            value={values.carrier}
            options={carriers}
            onValue={(value) => {
              set('carrier', value);
            }}
          />
        </div>
        <QueryView query={stuck}>
          {({ data, page }) =>
            data.length === 0 ? (
              <EmptyState
                title={state === 'OPEN' ? 'No shipment is stuck' : 'No resolved cases yet'}
              >
                <p>
                  {state === 'OPEN'
                    ? 'Every active shipment has moved within its usual time.'
                    : 'A case is resolved when the carrier reports something new.'}
                </p>
              </EmptyState>
            ) : (
              <>
                <div className="table-scroll">
                  <table className="data stack">
                    <caption className="visually-hidden">Stuck shipments, newest first</caption>
                    <thead>
                      <tr>
                        <th scope="col">Shipment</th>
                        <th scope="col">Status</th>
                        <th scope="col">Silence and limit</th>
                        <th scope="col">What happened</th>
                        <th scope="col">Carrier</th>
                        <th scope="col">{state === 'OPEN' ? 'Flagged' : 'Resolved'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.map(({ insight, shipment }) => (
                        <tr key={insight.id}>
                          <th scope="row">
                            <ShipmentLink shipment={shipment} />
                          </th>
                          <td data-label="Status">
                            <ShipmentStatus shipment={shipment} />
                          </td>
                          <td data-label="Silence">
                            {insight.silenceSeconds !== null &&
                              insight.thresholdSeconds !== null && (
                                <SilenceMeter
                                  silence={insight.silenceSeconds}
                                  limit={insight.thresholdSeconds}
                                  scale={longestSilence(data)}
                                />
                              )}
                          </td>
                          <td data-label="What happened" className="wrap">
                            <span className="two-line">
                              <span>{insight.explanation}</span>
                              {insight.explanationSource === 'AI' && (
                                <small>Written by the language model</small>
                              )}
                            </span>
                          </td>
                          <td data-label="Carrier">{shipment.carrier.name}</td>
                          <td data-label={state === 'OPEN' ? 'Flagged' : 'Resolved'}>
                            <RelativeTime iso={insight.resolvedAt ?? insight.detectedAt} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pager page={page} pager={pager} count={data.length} />
              </>
            )
          }
        </QueryView>
      </section>
    </>
  );
}
