import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { queries } from '../api/queries';
import type { CanonicalStatus, Summary } from '../api/types';
import { useAccount } from '../auth/useSession';
import { LinkButton } from '../components/Button';
import { PageHeader } from '../components/PageHeader';
import { ShipmentTable } from '../components/ShipmentTable';
import { EmptyState, QueryView } from '../components/States';
import { StatusMark } from '../components/Status';
import { formatCount } from '../lib/format';
import { LIVE_INTERVAL_MS, shipmentInterval } from '../lib/journey';
import { IN_MOTION, STATUS_LABEL } from '../lib/status';

const MAIN_LINE: CanonicalStatus[] = [
  'INFO_RECEIVED',
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];
const RETURN_LINE: CanonicalStatus[] = ['RTO_DELIVERED', 'RTO_INITIATED', 'FAILED_ATTEMPT'];
const OFF_LINE: CanonicalStatus[] = ['EXCEPTION', 'UNKNOWN', 'CANCELLED'];

function Station({ status, count }: { status: CanonicalStatus; count: number }) {
  return (
    <Link
      className={count === 0 ? 'station empty' : 'station'}
      data-status={status}
      to={`/shipments?status=${status}`}
    >
      <span className="station-count">{formatCount(count)}</span>
      <span className="station-stop" aria-hidden="true" />
      <span className="station-name">
        {status === 'UNKNOWN' ? 'No status yet or unrecognised' : STATUS_LABEL[status]}
      </span>
    </Link>
  );
}

/** All shipments as a line map: the way out on top, the way back below. */
function LineMap({ summary }: { summary: Summary }) {
  const count = (status: CanonicalStatus) =>
    summary.byStatus.find((entry) => entry.status === status)?.count ?? 0;
  const stations = (list: CanonicalStatus[]) =>
    list.map((status) => <Station key={status} status={status} count={count(status)} />);
  return (
    <section className="panel line-map" aria-labelledby="line-map-title">
      <header>
        <h2 id="line-map-title">Where everything is</h2>
        <p>
          <strong>{formatCount(summary.activeShipments)}</strong> active of{' '}
          {formatCount(summary.totalShipments)} shipments,{' '}
          <strong>{formatCount(summary.deliveredLast7Days)}</strong> delivered in the last 7 days
        </p>
      </header>
      <div className="line out">{stations(MAIN_LINE)}</div>
      <div className="line-lower">
        <div className="line back">{stations(RETURN_LINE)}</div>
        <ul className="off-line" aria-label="Not on the line">
          {OFF_LINE.map((status) => (
            <li key={status}>
              <Link to={`/shipments?status=${status}`}>
                <StatusMark status={status} />
                {status === 'UNKNOWN' ? 'No status yet or unrecognised' : STATUS_LABEL[status]}
                <strong>{formatCount(count(status))}</strong>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function AttentionItem({
  to,
  count,
  title,
  children,
}: {
  to: string;
  count: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <li className={count === 0 ? 'clear' : ''}>
      <Link to={to}>
        <strong>{formatCount(count)}</strong>
        <span>
          {title}
          <small>{count === 0 ? 'Nothing to do' : children}</small>
        </span>
      </Link>
    </li>
  );
}

function Attention({ summary }: { summary: Summary }) {
  return (
    <section className="panel" aria-labelledby="attention-title">
      <header>
        <h2 id="attention-title">Needs attention</h2>
      </header>
      <ul className="attention">
        <AttentionItem to="/insights/stuck" count={summary.openStuck} title="Stuck shipments">
          Silent for longer than usual
        </AttentionItem>
        <AttentionItem
          to="/insights/failed-deliveries"
          count={summary.openFailedDeliveries}
          title="Failed deliveries"
        >
          Sorted by reason, with a next step
        </AttentionItem>
        <AttentionItem
          to="/status-mappings"
          count={summary.mappingsToReview}
          title="Status phrases to review"
        >
          Carrier wording nobody has confirmed
        </AttentionItem>
        <AttentionItem
          to="/webhooks/deliveries?status=FAILED"
          count={summary.failedWebhookDeliveriesLast24h}
          title="Failed webhooks, last 24 hours"
        >
          Can be sent again
        </AttentionItem>
      </ul>
    </section>
  );
}

export function OverviewPage() {
  const { can } = useAccount();
  const moving = useQuery(queries.shipments({ status: IN_MOTION, limit: 8 }));
  const live = shipmentInterval(moving.data?.data) === LIVE_INTERVAL_MS;
  const summary = useQuery(queries.summary(live));
  const config = useQuery(queries.publicConfig());

  return (
    <>
      <PageHeader
        title="Overview"
        actions={
          can('shipments.write') && (
            <>
              <LinkButton to="/simulator">Simulate a shipment</LinkButton>
              <LinkButton to="/shipments?register=1" look="primary" icon="plus">
                Register shipments
              </LinkButton>
            </>
          )
        }
      />
      <QueryView query={summary}>
        {(data) =>
          data.totalShipments === 0 ? (
            <section className="panel">
              <EmptyState title="No shipments yet">
                <p>
                  Register a tracking number, or let the simulator send a parcel on its way. A
                  simulated journey takes about five minutes.
                </p>
                {can('shipments.write') && (
                  <LinkButton to="/simulator" look="primary">
                    Open the simulator
                  </LinkButton>
                )}
              </EmptyState>
            </section>
          ) : (
            <div className="overview">
              <LineMap summary={data} />
              <Attention summary={data} />
            </div>
          )
        }
      </QueryView>
      {summary.data?.totalShipments !== 0 && (
        <section className="panel" aria-labelledby="moving-title">
          <header>
            <h2 id="moving-title">On the way now</h2>
            <p>{live ? 'Refreshes every 5 seconds' : 'Refreshes every 30 seconds'}</p>
          </header>
          <QueryView query={moving}>
            {({ data }) =>
              data.length === 0 ? (
                <EmptyState title="Nothing is on the way">
                  <p>All registered shipments have finished their journey.</p>
                </EmptyState>
              ) : (
                <ShipmentTable shipments={data} caption="Newest unfinished shipments" />
              )
            }
          </QueryView>
        </section>
      )}
      {config.data?.aiMode === 'FALLBACK' && (
        <p className="footnote">
          The language model is off. Statuses come from rules, and unknown phrases wait in the
          review queue.
        </p>
      )}
    </>
  );
}
