import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, unwrap } from '../api/client';
import { queries, useAction } from '../api/queries';
import { API_BASE, API_ORIGIN } from '../api/transport';
import type { ApiKey, ApiKeyScope } from '../api/types';
import { useAccount } from '../auth/useSession';
import { Button } from '../components/Button';
import { CopyButton } from '../components/CopyButton';
import { ConfirmDialog, Dialog, SecretDialog } from '../components/Dialog';
import { Choice, TextField } from '../components/Field';
import { PageHeader } from '../components/PageHeader';
import { Pager } from '../components/Pager';
import { EmptyState, Forbidden, FormError, QueryView } from '../components/States';
import { DateTime, RelativeTime } from '../components/Time';
import { toast } from '../components/toast';
import { useForm } from '../lib/useForm';
import { useNow } from '../lib/useNow';
import { usePager } from '../lib/usePager';
import { lengthBetween } from '../lib/validation';

const SCOPES: { value: ApiKeyScope; label: string; help: string }[] = [
  { value: 'READ_WRITE', label: 'Read and write', help: 'Registers shipments, manages webhooks' },
  { value: 'READ', label: 'Read only', help: 'Reads shipments, insights and deliveries' },
];

const EXAMPLE = `curl -X POST ${API_BASE}/shipments \\
  -H "Authorization: Bearer $TRACK_RELAY_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"trackingNumber": "SIMN0000000042", "reference": "ORDER-1001"}'`;

function endOfDay(day: string): string {
  return new Date(`${day}T23:59:59`).toISOString();
}

function CreateKeyDialog({
  onCreated,
  onClose,
}: {
  onCreated: (key: string) => void;
  onClose: () => void;
}) {
  const [scope, setScope] = useState<ApiKeyScope>('READ_WRITE');
  const create = useAction(
    (body: { name: string; scope: ApiKeyScope; expiresAt?: string }) =>
      unwrap(api.POST('/api-keys', { body })),
    ['api-keys'],
  );
  const form = useForm({
    initial: { name: '', expiresAt: '' },
    checks: {
      name: lengthBetween('Name', 1, 80),
      expiresAt: (day) =>
        day !== '' && Date.parse(endOfDay(day)) <= Date.now()
          ? 'Choose a day in the future.'
          : null,
    },
    submit: async ({ name, expiresAt }) => {
      const created = await create.mutateAsync({
        name: name.trim(),
        scope,
        ...(expiresAt !== '' && { expiresAt: endOfDay(expiresAt) }),
      });
      onClose();
      onCreated(created.key);
    },
  });
  return (
    <Dialog title="Create API key" onClose={onClose}>
      <form onSubmit={(event) => void form.onSubmit(event)} noValidate>
        <FormError error={form.failure} />
        <TextField
          label="Name"
          autoComplete="off"
          hint="Where it is used, for example the order system."
          {...form.field('name')}
        />
        <Choice legend="Access" name="scope" value={scope} options={SCOPES} onValue={setScope} />
        <TextField
          label="Last valid day"
          optional
          type="date"
          hint="Without a day, the key works until you revoke it."
          {...form.field('expiresAt')}
        />
        <footer className="dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" look="primary" busy={form.busy}>
            Create key
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}

function KeyState({ item }: { item: ApiKey }) {
  const now = useNow();
  const expired = item.expiresAt !== null && Date.parse(item.expiresAt) <= now;
  const [tone, text] = item.revokedAt
    ? ['off', 'Revoked']
    : expired
      ? ['off', 'Expired']
      : ['good', 'Active'];
  return (
    <span className="two-line">
      <span className="status">
        <span className="mark" data-tone={tone} aria-hidden="true" />
        {text}
      </span>
      {item.expiresAt && !item.revokedAt && !expired && (
        <small>
          until <DateTime iso={item.expiresAt} />
        </small>
      )}
    </span>
  );
}

function Keys({ onCreate }: { onCreate: () => void }) {
  const pager = usePager('keys');
  const keys = useQuery(queries.apiKeys(pager.cursor));
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const revoke = useAction(
    (id: string) => unwrap(api.DELETE('/api-keys/{id}', { params: { path: { id } } })),
    ['api-keys'],
  );
  return (
    <section className="panel" aria-label="API keys">
      <QueryView query={keys}>
        {({ data, page }) =>
          data.length === 0 ? (
            <EmptyState title="No API key yet">
              <p>Your systems use a key to register shipments and read their status.</p>
              <Button look="primary" onClick={onCreate}>
                Create the first key
              </Button>
            </EmptyState>
          ) : (
            <>
              <div className="table-scroll">
                <table className="data stack">
                  <caption className="visually-hidden">API keys, newest first</caption>
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Access</th>
                      <th scope="col">State</th>
                      <th scope="col">Last used</th>
                      <th scope="col">Created</th>
                      <th scope="col">
                        <span className="visually-hidden">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.map((item) => (
                      <tr key={item.id}>
                        <th scope="row">
                          <span className="two-line">
                            <span>{item.name}</span>
                            <small className="mono">{item.prefix}…</small>
                          </span>
                        </th>
                        <td data-label="Access">
                          {item.scope === 'READ' ? 'Read only' : 'Read and write'}
                        </td>
                        <td data-label="State">
                          <KeyState item={item} />
                        </td>
                        <td data-label="Last used">
                          {item.lastUsedAt ? <RelativeTime iso={item.lastUsedAt} /> : 'Never'}
                        </td>
                        <td data-label="Created">
                          <DateTime iso={item.createdAt} />
                        </td>
                        <td className="row-action">
                          {!item.revokedAt && (
                            <Button
                              small
                              aria-label={`Revoke ${item.name}`}
                              onClick={() => {
                                setRevoking(item);
                              }}
                            >
                              Revoke
                            </Button>
                          )}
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
      {revoking && (
        <ConfirmDialog
          title={`Revoke “${revoking.name}”?`}
          confirmLabel="Revoke key"
          onConfirm={async () => {
            await revoke.mutateAsync(revoking.id);
            toast('Key revoked');
          }}
          onClose={() => {
            setRevoking(null);
          }}
        >
          <p>
            Requests with <code>{revoking.prefix}…</code> are refused from now on. This cannot be
            undone.
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}

export function ApiKeysPage() {
  const { can } = useAccount();
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const allowed = can('apiKeys.manage');
  const startCreating = () => {
    setCreating(true);
  };
  return (
    <>
      <PageHeader
        title="API keys"
        actions={
          allowed && (
            <Button look="primary" icon="plus" onClick={startCreating}>
              Create API key
            </Button>
          )
        }
      >
        For your own systems. A key is shown once, and only its hash is stored.
      </PageHeader>
      {allowed ? (
        <>
          <Keys onCreate={startCreating} />
          <section className="panel" aria-labelledby="example-title">
            <header>
              <h2 id="example-title">Register a shipment from the command line</h2>
              <CopyButton value={EXAMPLE} label="Copy command" />
            </header>
            <pre tabIndex={0}>{EXAMPLE}</pre>
            <p className="panel-body">
              Sending the same number again is safe, you get the existing shipment.{' '}
              <a href={`${API_ORIGIN}/api/docs`} target="_blank" rel="noopener noreferrer">
                API reference
              </a>
            </p>
          </section>
        </>
      ) : (
        <section className="panel">
          <Forbidden what="API keys give full access to shipments and webhooks." />
        </section>
      )}
      {creating && (
        <CreateKeyDialog
          onCreated={setSecret}
          onClose={() => {
            setCreating(false);
          }}
        />
      )}
      {secret !== null && (
        <SecretDialog
          title="Save your API key"
          label="API key"
          secret={secret}
          onClose={() => {
            setSecret(null);
          }}
        >
          <p>
            Send it as <code>Authorization: Bearer</code>. Keep it out of browsers and repositories.
          </p>
        </SecretDialog>
      )}
    </>
  );
}
