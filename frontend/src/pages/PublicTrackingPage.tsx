import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { toApiError } from '../api/errors';
import { queries } from '../api/queries';
import type { CanonicalStatus, PublicTracking } from '../api/types';
import { Brand } from '../components/Brand';
import { useTitle } from '../components/PageHeader';
import { EmptyState, QueryView } from '../components/States';
import { StatusMark } from '../components/Status';
import { DateTime, RelativeTime } from '../components/Time';
import { newestFirst, stationOf } from '../lib/journey';
import { STATUS_LABEL } from '../lib/status';

/** Plain sentences for the person who waits for the parcel. */
const HEADLINE: Record<CanonicalStatus, string> = {
  INFO_RECEIVED: 'The sender has announced your parcel',
  PICKED_UP: 'Your parcel has been picked up',
  IN_TRANSIT: 'Your parcel is on its way',
  OUT_FOR_DELIVERY: 'Your parcel is out for delivery',
  DELIVERED: 'Your parcel was delivered',
  FAILED_ATTEMPT: 'A delivery was tried without success',
  EXCEPTION: 'Your parcel is delayed',
  RTO_INITIATED: 'Your parcel is going back to the sender',
  RTO_DELIVERED: 'Your parcel went back to the sender',
  CANCELLED: 'This shipment was cancelled',
  UNKNOWN: 'Your parcel is being tracked',
};

const STOPS: CanonicalStatus[] = [
  'INFO_RECEIVED',
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

function Progress({ status }: { status: CanonicalStatus }) {
  const station = stationOf(status);
  const returning = status === 'RTO_INITIATED' || status === 'RTO_DELIVERED';
  if (station === null || returning) return null;
  return (
    <ol className="public-progress" data-status={status} aria-label="Progress">
      {STOPS.map((stop, index) => (
        <li
          key={stop}
          className={index < station ? 'passed' : index === station ? 'here' : ''}
          aria-current={index === station ? 'step' : undefined}
        >
          {STATUS_LABEL[stop]}
        </li>
      ))}
    </ol>
  );
}

function Tracking({ tracking }: { tracking: PublicTracking }) {
  return (
    <>
      {tracking.simulated && (
        <p className="demo-banner">
          <strong>Simulated parcel.</strong> This journey is a demonstration, nothing is being
          shipped.
        </p>
      )}
      <section className="public-card">
        <p className="public-from">
          {tracking.title ? `${tracking.title} from ` : 'From '}
          {tracking.senderName}
        </p>
        <h1>
          {tracking.events.length === 0 && tracking.status === 'UNKNOWN'
            ? 'Awaiting the first update'
            : HEADLINE[tracking.status]}
        </h1>
        {tracking.lastEventAt && (
          <p>
            Last update <RelativeTime iso={tracking.lastEventAt} />
          </p>
        )}
        <Progress status={tracking.status} />
        <dl className="fact-row">
          <div>
            <dt>Carrier</dt>
            <dd>{tracking.carrierName}</dd>
          </div>
          <div>
            <dt>Tracking number</dt>
            <dd className="mono">{tracking.trackingNumberMasked}</dd>
          </div>
        </dl>
      </section>
      <section className="public-card" aria-labelledby="public-timeline">
        <h2 id="public-timeline">What happened so far</h2>
        {tracking.events.length === 0 ? (
          <p>The carrier has not reported anything yet. This page updates by itself.</p>
        ) : (
          <ol className="public-timeline">
            {newestFirst(tracking.events).map((event) => (
              <li key={`${event.eventTime}-${event.description}`} data-status={event.status}>
                <StatusMark status={event.status} />
                <div>
                  <strong>
                    {event.status === 'UNKNOWN' ? event.description : STATUS_LABEL[event.status]}
                  </strong>
                  {event.location && <span>{event.location}</span>}
                  {event.status !== 'UNKNOWN' && <small>{event.description}</small>}
                </div>
                <DateTime iso={event.eventTime} />
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}

export function PublicTrackingPage() {
  const { publicId = '' } = useParams();
  const tracking = useQuery(queries.publicTracking(publicId));
  useTitle('Track your parcel');
  const missing = tracking.error && toApiError(tracking.error).code === 'not-found';
  return (
    <div className="public">
      <header>
        <Brand />
      </header>
      <main>
        {missing ? (
          <section className="public-card">
            <EmptyState title="We cannot find this parcel">
              <p>Check that the link is complete. The sender may also have removed the shipment.</p>
            </EmptyState>
          </section>
        ) : (
          <QueryView query={tracking}>{(data) => <Tracking tracking={data} />}</QueryView>
        )}
      </main>
    </div>
  );
}
