import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { api, unwrap } from '../api/client';
import { toApiError } from '../api/errors';
import { queries, useAction } from '../api/queries';
import type { WebhookDeliveryDetail } from '../api/types';
import { useAccount } from '../auth/useSession';
import { Button } from '../components/Button';
import { CopyButton } from '../components/CopyButton';
import { useTitle } from '../components/PageHeader';
import { EmptyState, QueryView } from '../components/States';
import { DeliveryBadge } from '../components/Status';
import { DateTime, RelativeTime } from '../components/Time';
import { toast } from '../components/toast';
import { formatCount } from '../lib/format';
import { prettyJson } from '../lib/json';
import { DELIVERY_ERROR_LABEL } from '../lib/status';

function ReplayButton({ delivery }: { delivery: WebhookDeliveryDetail }) {
  const navigate = useNavigate();
  const replay = useAction(
    () =>
      unwrap(
        api.POST('/webhook-deliveries/{id}/replay', { params: { path: { id: delivery.id } } }),
      ),
    ['deliveries'],
  );
  const finished = delivery.status === 'SUCCEEDED' || delivery.status === 'FAILED';
  const run = async () => {
    try {
      const created = await replay.mutateAsync(undefined);
      toast('Sending the same event again');
      void navigate(`/webhooks/deliveries/${created.id}`);
    } catch (error) {
      toast(toApiError(error).detail, 'problem');
    }
  };
  return (
    <Button
      look="primary"
      icon="refresh"
      busy={replay.isPending}
      disabled={!finished}
      title={finished ? undefined : 'Possible when this delivery has finished'}
      onClick={() => void run()}
    >
      Send again
    </Button>
  );
}

function AttemptList({ delivery }: { delivery: WebhookDeliveryDetail }) {
  if (delivery.attempts.length === 0) {
    return <p className="panel-body muted">The first attempt starts in a moment.</p>;
  }
  return (
    <ol className="attempt-list">
      {delivery.attempts.map((attempt) => {
        const success = attempt.error === null && attempt.responseCode !== null;
        return (
          <li key={attempt.attempt}>
            <span className="attempt-number">{attempt.attempt}</span>
            <div>
              <p className="status">
                <span
                  className="mark"
                  data-tone={success ? 'good' : attempt.error ? 'bad' : 'off'}
                  aria-hidden="true"
                />
                {attempt.responseCode !== null && `Answered ${attempt.responseCode}`}
                {attempt.error !== null &&
                  attempt.error !== 'HTTP_STATUS' &&
                  DELIVERY_ERROR_LABEL[attempt.error]}
                {attempt.responseCode === null && attempt.error === null && 'Waiting for an answer'}
              </p>
              {attempt.responseExcerpt && <pre>{attempt.responseExcerpt}</pre>}
            </div>
            <p className="muted">
              <DateTime iso={attempt.startedAt} seconds />
              {attempt.durationMs !== null && <br />}
              {attempt.durationMs !== null && `${formatCount(attempt.durationMs)} ms`}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

function Detail({ delivery }: { delivery: WebhookDeliveryDetail }) {
  const { can } = useAccount();
  const body = prettyJson(delivery.requestBody);
  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">
            <Link to="/webhooks/deliveries">Delivery log</Link>
          </p>
          <h1>{delivery.eventType}</h1>
          <p className="mono">{delivery.eventId}</p>
        </div>
        {can('webhooks.write') && (
          <div className="actions">
            <ReplayButton delivery={delivery} />
          </div>
        )}
      </header>
      <section className="panel" aria-label="Summary">
        <dl className="fact-row">
          <div>
            <dt>Result</dt>
            <dd>
              <DeliveryBadge status={delivery.status} />
            </dd>
          </div>
          <div>
            <dt>Attempts</dt>
            <dd>
              {delivery.attemptCount} of {delivery.maxAttempts}
            </dd>
          </div>
          <div>
            <dt>{delivery.completedAt ? 'Finished' : 'Next try'}</dt>
            <dd>
              {delivery.completedAt ? (
                <DateTime iso={delivery.completedAt} seconds />
              ) : delivery.nextAttemptAt ? (
                <RelativeTime iso={delivery.nextAttemptAt} />
              ) : (
                'Now'
              )}
            </dd>
          </div>
          <div>
            <dt>Shipment</dt>
            <dd>
              {delivery.shipmentId ? (
                <Link to={`/shipments/${delivery.shipmentId}`}>
                  {delivery.trackingNumber ?? 'Open shipment'}
                </Link>
              ) : (
                'None'
              )}
            </dd>
          </div>
          {delivery.replayOf && (
            <div>
              <dt>Replay of</dt>
              <dd>
                <Link to={`/webhooks/deliveries/${delivery.replayOf}`}>Earlier delivery</Link>
              </dd>
            </div>
          )}
          <div className="grow">
            <dt>Endpoint</dt>
            <dd>
              <code>{delivery.endpointUrl}</code>
            </dd>
          </div>
        </dl>
      </section>
      <div className="delivery-grid">
        <section className="panel" aria-labelledby="attempts-title">
          <header>
            <h2 id="attempts-title">Attempts</h2>
          </header>
          <AttemptList delivery={delivery} />
        </section>
        <section className="panel" aria-labelledby="body-title">
          <header>
            <h2 id="body-title">Signed body</h2>
            <CopyButton value={delivery.requestBody} label="Copy exact body" />
          </header>
          <pre tabIndex={0}>{body}</pre>
        </section>
      </div>
    </>
  );
}

export function DeliveryPage() {
  useTitle('Webhook delivery');
  const { id = '' } = useParams();
  const delivery = useQuery(queries.delivery(id));
  if (delivery.error && toApiError(delivery.error).code === 'not-found') {
    return (
      <EmptyState title="This delivery does not exist">
        <p>It may have been removed when the demo was reset.</p>
        <Link to="/webhooks/deliveries">Back to the delivery log</Link>
      </EmptyState>
    );
  }
  return (
    <QueryView query={delivery}>{(data) => <Detail key={data.id} delivery={data} />}</QueryView>
  );
}
