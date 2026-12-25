import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, unwrap } from '../api/client';
import { toApiError } from '../api/errors';
import { queries, useAction } from '../api/queries';
import type { ShipmentDetail } from '../api/types';
import { useAccount } from '../auth/useSession';
import { Button } from '../components/Button';
import { CopyButton } from '../components/CopyButton';
import { ConfirmDialog } from '../components/Dialog';
import { InsightNote } from '../components/InsightNote';
import { JourneyStrip } from '../components/JourneyStrip';
import { useTitle } from '../components/PageHeader';
import { Pager } from '../components/Pager';
import { EmptyState, QueryView, RowsLoading } from '../components/States';
import { DeliveryBadge, JourneyLine } from '../components/Status';
import { DateTime, RelativeTime } from '../components/Time';
import { Timeline } from '../components/Timeline';
import { toast } from '../components/toast';
import { shipmentStatusLabel, TRACKING_STATE } from '../lib/status';
import { usePager } from '../lib/usePager';

function RefreshButton({ id }: { id: string }) {
  const [cooldown, setCooldown] = useState(0);
  const refresh = useAction(
    () => unwrap(api.POST('/shipments/{id}/refresh', { params: { path: { id } } })),
    ['shipments'],
  );
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => {
      setCooldown(cooldown - 1);
    }, 1_000);
    return () => {
      clearTimeout(timer);
    };
  }, [cooldown]);

  const run = async () => {
    try {
      await refresh.mutateAsync(undefined);
      toast('Asking the carrier now');
      setCooldown(15);
    } catch (reason) {
      const error = toApiError(reason);
      if (error.code === 'refresh-cooldown') setCooldown(error.retryAfterSeconds ?? 15);
      else toast(error.detail, 'problem');
    }
  };
  return (
    <Button
      icon="refresh"
      busy={refresh.isPending}
      disabled={cooldown > 0}
      onClick={() => void run()}
    >
      {cooldown > 0 ? `Refresh in ${cooldown} s` : 'Refresh'}
    </Button>
  );
}

function DeleteShipment({ shipment }: { shipment: ShipmentDetail }) {
  const [asking, setAsking] = useState(false);
  const navigate = useNavigate();
  const remove = useAction(
    () =>
      unwrap(api.DELETE('/shipments/{id}', { params: { path: { id: shipment.id } } })).then(() =>
        navigate('/shipments', { replace: true }),
      ),
    ['shipments', 'summary', 'insights'],
  );
  return (
    <>
      <Button
        onClick={() => {
          setAsking(true);
        }}
      >
        Delete
      </Button>
      {asking && (
        <ConfirmDialog
          title="Delete this shipment?"
          confirmLabel="Delete shipment"
          onConfirm={async () => {
            await remove.mutateAsync(undefined);
            toast('Shipment deleted');
          }}
          onClose={() => {
            setAsking(false);
          }}
        >
          <p>
            <code>{shipment.trackingNumber}</code> and its {shipment.eventCount} events are removed.
            The public tracking link stops working for good.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}

function Facts({ shipment }: { shipment: ShipmentDetail }) {
  const state = TRACKING_STATE[shipment.trackingState];
  return (
    <section className="panel" aria-labelledby="facts-title">
      <header>
        <h2 id="facts-title">Tracking</h2>
      </header>
      <dl className="facts">
        <dt>State</dt>
        <dd>
          {state.label}
          <small>{state.help}</small>
        </dd>
        <dt>Carrier</dt>
        <dd>{shipment.carrier.name}</dd>
        {shipment.simulated && (
          <>
            <dt>Speed</dt>
            <dd>
              {shipment.timeScale > 1 ? `${shipment.timeScale} times faster` : 'Real speed'}
              <small>Simulated journey</small>
            </dd>
          </>
        )}
        <dt>Last checked</dt>
        <dd>{shipment.lastPolledAt ? <RelativeTime iso={shipment.lastPolledAt} /> : 'Not yet'}</dd>
        {shipment.nextPollAt && (
          <>
            <dt>Next check</dt>
            <dd>
              <RelativeTime iso={shipment.nextPollAt} />
            </dd>
          </>
        )}
        {shipment.pollFailures > 0 && (
          <>
            <dt>Failed checks</dt>
            <dd>{shipment.pollFailures} in a row</dd>
          </>
        )}
        <dt>Registered</dt>
        <dd>
          <DateTime iso={shipment.createdAt} />
        </dd>
      </dl>
    </section>
  );
}

function PublicLink({ shipment }: { shipment: ShipmentDetail }) {
  return (
    <section className="panel" aria-labelledby="public-title">
      <header>
        <h2 id="public-title">Page for the recipient</h2>
      </header>
      <div className="panel-body">
        <p>Anyone with the link sees the status and timeline, without remarks.</p>
        <div className="button-row">
          <CopyButton value={shipment.publicUrl} label="Copy link" />
          <Link to={`/t/${shipment.publicId}`} target="_blank" rel="noopener">
            Open the page
          </Link>
        </div>
      </div>
    </section>
  );
}

function ShipmentWebhooks({ id }: { id: string }) {
  const deliveries = useQuery(queries.deliveries({ shipmentId: id, limit: 5 }));
  return (
    <section className="panel" aria-labelledby="hooks-title">
      <header>
        <h2 id="hooks-title">Webhooks sent</h2>
        <Link to={`/webhooks/deliveries?shipmentId=${id}`}>All</Link>
      </header>
      <QueryView query={deliveries} loading={<RowsLoading rows={2} />}>
        {({ data }) =>
          data.length === 0 ? (
            <p className="panel-body muted">None for this shipment.</p>
          ) : (
            <ul className="mini-list">
              {data.map((delivery) => (
                <li key={delivery.id}>
                  <Link to={`/webhooks/deliveries/${delivery.id}`}>{delivery.eventType}</Link>
                  <DeliveryBadge status={delivery.status} />
                  <RelativeTime iso={delivery.createdAt} />
                </li>
              ))}
            </ul>
          )
        }
      </QueryView>
    </section>
  );
}

/** The detail holds the newest 50 events. Longer histories are read page by page. */
function AllEvents({ id }: { id: string }) {
  const pager = usePager(id);
  const events = useQuery(queries.shipmentEvents(id, pager.cursor));
  return (
    <QueryView query={events}>
      {({ data, page }) => (
        <>
          <Timeline shipmentId={id} events={data} />
          <Pager page={page} pager={pager} count={data.length} />
        </>
      )}
    </QueryView>
  );
}

function Detail({ shipment }: { shipment: ShipmentDetail }) {
  const { can } = useAccount();
  const mayWrite = can('shipments.write');
  const open = shipment.insights.filter((insight) => insight.state === 'OPEN');
  const past = shipment.insights.filter((insight) => insight.state === 'RESOLVED');
  return (
    <>
      <header className="page-header shipment-header">
        <div>
          <p className="eyebrow">
            <Link to="/shipments">Shipments</Link>
          </p>
          <h1 className="mono">{shipment.trackingNumber}</h1>
          <p>{[shipment.reference, shipment.title].filter(Boolean).join(', ') || 'No reference'}</p>
        </div>
        {mayWrite && (
          <div className="actions">
            {shipment.trackingState !== 'COMPLETED' && <RefreshButton id={shipment.id} />}
            <DeleteShipment shipment={shipment} />
          </div>
        )}
      </header>
      <section className="panel journey" aria-label="Journey">
        <div className="journey-now">
          <p className="big-status">{shipmentStatusLabel(shipment)}</p>
          <JourneyLine status={shipment.status} />
          <p>
            {shipment.lastEventAt ? (
              <>
                {shipment.lastLocation && `${shipment.lastLocation}, `}
                <RelativeTime iso={shipment.lastEventAt} />
              </>
            ) : (
              'The carrier has not reported anything yet.'
            )}
          </p>
        </div>
        <JourneyStrip events={shipment.events} timeScale={shipment.timeScale} />
      </section>
      <div className="detail-grid">
        <section className="panel" aria-labelledby="timeline-title">
          <header>
            <h2 id="timeline-title">Timeline</h2>
            <p>
              {shipment.eventCount} {shipment.eventCount === 1 ? 'event' : 'events'}
            </p>
          </header>
          {shipment.events.length === 0 ? (
            <EmptyState title="Awaiting first update">
              <p>Events appear here by themselves as soon as the carrier reports one.</p>
            </EmptyState>
          ) : shipment.eventCount > shipment.events.length ? (
            <AllEvents id={shipment.id} />
          ) : (
            <Timeline shipmentId={shipment.id} events={shipment.events} />
          )}
        </section>
        <aside>
          {open.map((insight) => (
            <InsightNote key={insight.id} insight={insight} />
          ))}
          <Facts shipment={shipment} />
          <PublicLink shipment={shipment} />
          <ShipmentWebhooks id={shipment.id} />
          {past.length > 0 && (
            <details className="panel past-insights">
              <summary>Resolved alerts ({past.length})</summary>
              {past.map((insight) => (
                <InsightNote key={insight.id} insight={insight} />
              ))}
            </details>
          )}
        </aside>
      </div>
    </>
  );
}

export function ShipmentPage() {
  const { id = '' } = useParams();
  const shipment = useQuery(queries.shipment(id));
  useTitle(shipment.data?.trackingNumber ?? 'Shipment');
  if (shipment.error && toApiError(shipment.error).code === 'not-found') {
    return (
      <EmptyState title="This shipment does not exist">
        <p>It may have been deleted, or the demo was reset.</p>
        <Link to="/shipments">Back to all shipments</Link>
      </EmptyState>
    );
  }
  return (
    <QueryView query={shipment}>{(data) => <Detail key={data.id} shipment={data} />}</QueryView>
  );
}
