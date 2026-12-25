import { useQuery } from '@tanstack/react-query';
import { queries } from '../api/queries';
import type { FailureCategory } from '../api/types';
import { FilterSelect } from '../components/Field';
import { PageHeader } from '../components/PageHeader';
import { Pager } from '../components/Pager';
import { ShipmentLink } from '../components/ShipmentTable';
import { EmptyState, QueryView } from '../components/States';
import { ShipmentStatus } from '../components/Status';
import { RelativeTime } from '../components/Time';
import { useCarrierOptions } from '../components/useCarrierOptions';
import { ACTION_LABEL, FAILURE_LABEL } from '../lib/status';
import { oneOf, useFilters } from '../lib/useFilters';
import { usePager } from '../lib/usePager';
import { StateTabs } from './insights/StateTabs';

const CATEGORIES = Object.entries(FAILURE_LABEL) as [FailureCategory, string][];

export function FailedDeliveriesPage() {
  const { values, set, key } = useFilters(['state', 'carrier', 'category']);
  const state = values.state === 'RESOLVED' ? 'RESOLVED' : 'OPEN';
  const category = oneOf(
    values.category,
    CATEGORIES.map(([code]) => code),
  );
  const pager = usePager(key);
  const carriers = useCarrierOptions();
  const failed = useQuery(
    queries.failedDeliveries({
      state,
      ...(values.carrier !== '' && { carrier: values.carrier }),
      ...(category && { category }),
      ...(pager.cursor !== undefined && { cursor: pager.cursor }),
    }),
  );
  return (
    <>
      <PageHeader title="Failed deliveries">
        One row per failed attempt. The reason comes from the remark of the courier, and the next
        step follows from the reason.
      </PageHeader>
      <section className="panel" aria-label="Failed deliveries">
        <div className="filters">
          <StateTabs
            value={state}
            onValue={(next) => {
              set('state', next === 'OPEN' ? '' : next);
            }}
          />
          <FilterSelect
            label="Reason"
            value={category ?? ''}
            options={CATEGORIES}
            onValue={(value) => {
              set('category', value);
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
        <QueryView query={failed}>
          {({ data, page }) =>
            data.length === 0 ? (
              <EmptyState title="No failed delivery here">
                <p>
                  {state === 'OPEN'
                    ? 'Cases close by themselves when the shipment reaches its end.'
                    : 'Closed cases appear here after a shipment was delivered or returned.'}
                </p>
              </EmptyState>
            ) : (
              <>
                <div className="table-scroll">
                  <table className="data stack">
                    <caption className="visually-hidden">Failed attempts, newest first</caption>
                    <thead>
                      <tr>
                        <th scope="col">Shipment</th>
                        <th scope="col">Reason</th>
                        <th scope="col">The courier noted</th>
                        <th scope="col">Next step</th>
                        <th scope="col">Status now</th>
                        <th scope="col">Failed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.map(({ insight, shipment }) => (
                        <tr key={insight.id}>
                          <th scope="row">
                            <ShipmentLink shipment={shipment} />
                          </th>
                          <td data-label="Reason">
                            <span className="two-line">
                              <strong>
                                {insight.category ? FAILURE_LABEL[insight.category] : 'Not known'}
                              </strong>
                              {insight.classificationPending ? (
                                <small>Waiting for the language model</small>
                              ) : (
                                insight.explanationSource === 'AI' && (
                                  <small>Read by the language model</small>
                                )
                              )}
                            </span>
                          </td>
                          <td data-label="The courier noted" className="wrap">
                            {insight.remark ? `“${insight.remark}”` : 'No remark'}
                          </td>
                          <td data-label="Next step" className="wrap">
                            {insight.suggestedAction && ACTION_LABEL[insight.suggestedAction]}
                          </td>
                          <td data-label="Status now">
                            <ShipmentStatus shipment={shipment} />
                          </td>
                          <td data-label="Failed">
                            <RelativeTime iso={insight.detectedAt} />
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
