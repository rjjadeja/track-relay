import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, unwrap } from '../api/client';
import { toApiError } from '../api/errors';
import { queries, useAction } from '../api/queries';
import type { WebhookEndpoint, WebhookEndpointSecret } from '../api/types';
import { useAccount } from '../auth/useSession';
import { Button, LinkButton } from '../components/Button';
import { ConfirmDialog, SecretDialog } from '../components/Dialog';
import { PageHeader } from '../components/PageHeader';
import { Pager } from '../components/Pager';
import { EmptyState, QueryView, RowsLoading } from '../components/States';
import { DateTime } from '../components/Time';
import { toast } from '../components/toast';
import { usePager } from '../lib/usePager';
import { EndpointDialog } from './webhooks/EndpointDialog';
import { TestReceiverPanel } from './webhooks/TestReceiverPanel';

type Open = 'edit' | 'rotate' | 'delete' | null;

function EndpointItem({
  endpoint,
  mayWrite,
  onSecret,
}: {
  endpoint: WebhookEndpoint;
  mayWrite: boolean;
  onSecret: (secret: WebhookEndpointSecret) => void;
}) {
  const [open, setOpen] = useState<Open>(null);
  const navigate = useNavigate();
  const params = { path: { id: endpoint.id } };
  const test = useAction(
    () => unwrap(api.POST('/webhook-endpoints/{id}/test', { params })),
    ['deliveries'],
  );
  const toggle = useAction(
    () =>
      unwrap(api.PATCH('/webhook-endpoints/{id}', { params, body: { active: !endpoint.active } })),
    ['endpoints'],
  );
  const rotate = useAction(
    () => unwrap(api.POST('/webhook-endpoints/{id}/rotate-secret', { params })),
    ['endpoints'],
  );
  const remove = useAction(
    () => unwrap(api.DELETE('/webhook-endpoints/{id}', { params })),
    ['endpoints', 'deliveries'],
  );
  const close = () => {
    setOpen(null);
  };
  const guarded = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      toast(toApiError(error).detail, 'problem');
    }
  };
  return (
    <li className="endpoint">
      <div className="endpoint-main">
        <h3>
          <span className="mark" data-tone={endpoint.active ? 'good' : 'off'} aria-hidden="true" />
          <code>{endpoint.url}</code>
        </h3>
        <p>
          {endpoint.active
            ? 'On'
            : endpoint.disabledReason === 'GONE'
              ? 'Off, the receiver answered 410 Gone'
              : 'Off'}
          {endpoint.description && `. ${endpoint.description}`}
        </p>
        <p className="muted">
          {endpoint.events.join(', ')}. Added <DateTime iso={endpoint.createdAt} />.{' '}
          <Link to={`/webhooks/deliveries?endpointId=${endpoint.id}`}>Deliveries</Link>
        </p>
      </div>
      {mayWrite && (
        <div className="button-row">
          <Button
            small
            busy={test.isPending}
            disabled={!endpoint.active}
            onClick={() =>
              void guarded(async () => {
                const delivery = await test.mutateAsync(undefined);
                toast('Test event queued');
                void navigate(`/webhooks/deliveries/${delivery.id}`);
              })
            }
          >
            Send a test
          </Button>
          <Button
            small
            onClick={() => {
              setOpen('edit');
            }}
          >
            Edit
          </Button>
          <Button
            small
            busy={toggle.isPending}
            onClick={() => void guarded(() => toggle.mutateAsync(undefined))}
          >
            {endpoint.active ? 'Turn off' : 'Turn on'}
          </Button>
          <Button
            small
            onClick={() => {
              setOpen('rotate');
            }}
          >
            New secret
          </Button>
          <Button
            small
            onClick={() => {
              setOpen('delete');
            }}
          >
            Delete
          </Button>
        </div>
      )}
      {open === 'edit' && <EndpointDialog endpoint={endpoint} onClose={close} />}
      {open === 'rotate' && (
        <ConfirmDialog
          title="Create a new signing secret?"
          confirmLabel="Create new secret"
          onConfirm={async () => {
            onSecret(await rotate.mutateAsync(undefined));
          }}
          onClose={close}
        >
          <p>
            For 24 hours every delivery is signed with both secrets, so you can switch without
            missing one.
          </p>
        </ConfirmDialog>
      )}
      {open === 'delete' && (
        <ConfirmDialog
          title="Delete this endpoint?"
          confirmLabel="Delete endpoint"
          onConfirm={async () => {
            await remove.mutateAsync(undefined);
            toast('Endpoint deleted');
          }}
          onClose={close}
        >
          <p>
            <code>{endpoint.url}</code> receives nothing from now on.
          </p>
        </ConfirmDialog>
      )}
    </li>
  );
}

export function WebhooksPage() {
  const { can } = useAccount();
  const mayWrite = can('webhooks.write');
  const pager = usePager('endpoints');
  const endpoints = useQuery(queries.endpoints(pager.cursor));
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<WebhookEndpointSecret | null>(null);

  return (
    <>
      <PageHeader
        title="Webhook endpoints"
        actions={
          <>
            <LinkButton to="/webhooks/deliveries">Delivery log</LinkButton>
            {mayWrite && (
              <Button
                look="primary"
                icon="plus"
                onClick={() => {
                  setAdding(true);
                }}
              >
                Add endpoint
              </Button>
            )}
          </>
        }
      >
        Every status change is signed, sent, and tried up to eight times.
      </PageHeader>
      <div className="webhooks-grid">
        <section className="panel" aria-label="Endpoints">
          <header>
            <h2>Your endpoints</h2>
          </header>
          <QueryView query={endpoints} loading={<RowsLoading rows={3} />}>
            {({ data, page }) =>
              data.length === 0 ? (
                <EmptyState title="No endpoint yet">
                  <p>
                    Add the URL of your system. To see it work without a server, use the test
                    receiver of this workspace.
                  </p>
                </EmptyState>
              ) : (
                <>
                  <ul className="endpoints">
                    {data.map((endpoint) => (
                      <EndpointItem
                        key={endpoint.id}
                        endpoint={endpoint}
                        mayWrite={mayWrite}
                        onSecret={setSecret}
                      />
                    ))}
                  </ul>
                  {(page.hasMore || pager.number > 1) && (
                    <Pager page={page} pager={pager} count={data.length} />
                  )}
                </>
              )
            }
          </QueryView>
        </section>
        <TestReceiverPanel mayWrite={mayWrite} />
      </div>
      {adding && (
        <EndpointDialog
          onCreated={setSecret}
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
      {secret && (
        <SecretDialog
          title="Save the signing secret"
          label="Signing secret"
          secret={secret.secret}
          onClose={() => {
            setSecret(null);
          }}
        >
          <p>
            Use it to check the <code>webhook-signature</code> header. Any Standard Webhooks library
            can do that.
          </p>
          {secret.previousSecretExpiresAt && (
            <p>
              The old secret works until <DateTime iso={secret.previousSecretExpiresAt} />.
            </p>
          )}
        </SecretDialog>
      )}
    </>
  );
}
