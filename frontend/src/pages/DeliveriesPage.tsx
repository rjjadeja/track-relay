import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { queries } from '../api/queries';
import type { DeliveryStatus, WebhookDelivery } from '../api/types';
import { Button, LinkButton } from '../components/Button';
import { FilterSelect } from '../components/Field';
import { PageHeader } from '../components/PageHeader';
import { Pager } from '../components/Pager';
import { EmptyState, QueryView } from '../components/States';
import { DeliveryBadge, StatusText } from '../components/Status';
import { RelativeTime } from '../components/Time';
import { DELIVERY_ERROR_LABEL, DELIVERY_LABEL } from '../lib/status';
import { oneOf, useFilters } from '../lib/useFilters';
import { usePager } from '../lib/usePager';
import { Attempts } from './webhooks/Attempts';

const STATUSES = Object.entries(DELIVERY_LABEL) as [DeliveryStatus, string][];

export function answerText(delivery: Pick<WebhookDelivery, 'responseCode' | 'lastError'>): string {
  if (delivery.lastError === 'HTTP_STATUS' && delivery.responseCode !== null) {
    return `Answered ${delivery.responseCode}`;
  }
  if (delivery.lastError !== null) return DELIVERY_ERROR_LABEL[delivery.lastError];
  return delivery.responseCode === null ? 'No answer yet' : `Answered ${delivery.responseCode}`;
}

export function DeliveriesPage() {
  const { values, set, clear, active, key } = useFilters(['status', 'endpointId', 'shipmentId']);
  const status = oneOf(
    values.status,
    STATUSES.map(([code]) => code),
  );
  const pager = usePager(key);
  const endpoints = useQuery(queries.endpoints());
  const deliveries = useQuery(
    queries.deliveries({
      ...(status && { status }),
      ...(values.endpointId !== '' && { endpointId: values.endpointId }),
      ...(values.shipmentId !== '' && { shipmentId: values.shipmentId }),
      ...(pager.cursor !== undefined && { cursor: pager.cursor }),
    }),
  );
  return (
    <>
      <PageHeader title="Delivery log" actions={<LinkButton to="/webhooks">Endpoints</LinkButton>}>
        Every webhook this workspace has sent, with each attempt. Finished ones can be sent again.
      </PageHeader>
      <section className="panel" aria-label="Deliveries">
        <div className="filters">
          <FilterSelect
            label="Result"
            value={status ?? ''}
            options={STATUSES}
            onValue={(value) => {
              set('status', value);
            }}
          />
          <FilterSelect
            label="Endpoint"
            value={values.endpointId}
            options={(endpoints.data?.data ?? []).map((item) => [item.id, item.url] as const)}
            onValue={(value) => {
              set('endpointId', value);
            }}
          />
          {values.shipmentId !== '' && (
            <span className="tag">
              One shipment: <Link to={`/shipments/${values.shipmentId}`}>open it</Link>
            </span>
          )}
          {active && (
            <Button look="quiet" small onClick={clear}>
              Clear filters
            </Button>
          )}
        </div>
        <QueryView query={deliveries}>
          {({ data, page }) =>
            data.length === 0 ? (
              <EmptyState title={active ? 'No delivery matches' : 'Nothing sent yet'}>
                {active ? (
                  <Button onClick={clear}>Clear filters</Button>
                ) : (
                  <p>Deliveries appear after an endpoint exists and a shipment changes.</p>
                )}
              </EmptyState>
            ) : (
              <>
                <div className="table-scroll">
                  <table className="data stack">
                    <caption className="visually-hidden">Webhook deliveries, newest first</caption>
                    <thead>
                      <tr>
                        <th scope="col">Event</th>
                        <th scope="col">Result</th>
                        <th scope="col">Attempts</th>
                        <th scope="col">Last answer</th>
                        <th scope="col">Shipment</th>
                        <th scope="col">Endpoint</th>
                        <th scope="col">Created</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.map((delivery) => (
                        <tr key={delivery.id}>
                          <th scope="row">
                            <span className="two-line">
                              <Link to={`/webhooks/deliveries/${delivery.id}`}>
                                {delivery.eventType}
                              </Link>
                              <small className="mono" title={delivery.eventId}>
                                evt_…{delivery.eventId.slice(-12)}
                              </small>
                            </span>
                          </th>
                          <td data-label="Result">
                            <span className="two-line">
                              <DeliveryBadge status={delivery.status} />
                              {delivery.replayOf && <small>Replay</small>}
                            </span>
                          </td>
                          <td data-label="Attempts">
                            <Attempts delivery={delivery} />
                          </td>
                          <td data-label="Last answer">
                            <span className="two-line">
                              <span>{answerText(delivery)}</span>
                              {delivery.nextAttemptAt && delivery.status === 'RETRYING' && (
                                <small>
                                  Next try <RelativeTime iso={delivery.nextAttemptAt} />
                                </small>
                              )}
                            </span>
                          </td>
                          <td data-label="Shipment">
                            {delivery.shipmentId ? (
                              <span className="two-line">
                                <Link className="mono" to={`/shipments/${delivery.shipmentId}`}>
                                  {delivery.trackingNumber ?? 'Open'}
                                </Link>
                                {delivery.eventStatus && (
                                  <small>
                                    <StatusText status={delivery.eventStatus} />
                                  </small>
                                )}
                              </span>
                            ) : (
                              <span className="muted">None</span>
                            )}
                          </td>
                          <td data-label="Endpoint">
                            <code className="clip" title={delivery.endpointUrl}>
                              {delivery.endpointUrl.replace(/^https?:\/\//, '')}
                            </code>
                          </td>
                          <td data-label="Created">
                            <RelativeTime iso={delivery.createdAt} />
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
