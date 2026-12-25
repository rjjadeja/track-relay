import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, unwrap } from '../api/client';
import { queries, useAction } from '../api/queries';
import type { Carrier, CarrierAccount } from '../api/types';
import { useAccount } from '../auth/useSession';
import { Button } from '../components/Button';
import { CopyButton } from '../components/CopyButton';
import { ConfirmDialog, Dialog } from '../components/Dialog';
import { TextField } from '../components/Field';
import { PageHeader } from '../components/PageHeader';
import { FormError, QueryView } from '../components/States';
import { RelativeTime } from '../components/Time';
import { toast } from '../components/toast';
import { useForm } from '../lib/useForm';
import { required } from '../lib/validation';

const REFRESHES = ['carriers', 'carrier-accounts', 'shipments'];

const VERIFICATION: Record<CarrierAccount['webhookVerification'], string> = {
  CONFIGURED: 'Incoming webhooks are verified.',
  MISSING_TOKEN: 'Add the webhook token, otherwise incoming webhooks are refused.',
  NOT_SUPPORTED: 'This carrier does not send webhooks.',
};

function readiness(carrier: Carrier, account: CarrierAccount | undefined) {
  if (carrier.availability === 'STUB') return { tone: 'off', text: 'Stub, not available' };
  if (account?.status === 'AUTH_FAILED') return { tone: 'bad', text: 'Credentials rejected' };
  if (account?.status === 'DISABLED') return { tone: 'off', text: 'Switched off' };
  if (!carrier.configured) return { tone: 'off', text: 'Not set up' };
  if (carrier.health === 'PAUSED') return { tone: 'bad', text: 'Paused after failures' };
  if (carrier.health === 'RECOVERING') return { tone: 'warn', text: 'Recovering' };
  return { tone: 'good', text: 'Ready' };
}

function CredentialsDialog({
  carrier,
  account,
  onClose,
}: {
  carrier: Carrier;
  account: CarrierAccount | undefined;
  onClose: () => void;
}) {
  const [enabled, setEnabled] = useState(account?.status !== 'DISABLED');
  const save = useAction(
    (credentials: Record<string, string>) =>
      unwrap(
        api.PUT('/carrier-accounts/{carrier}', {
          params: { path: { carrier: carrier.code } },
          body: { credentials, enabled },
        }),
      ),
    REFRESHES,
  );
  const form = useForm<Record<string, string>>({
    initial: Object.fromEntries(carrier.credentialFields.map((field) => [field.name, ''])),
    checks: Object.fromEntries(
      carrier.credentialFields
        .filter((field) => field.required)
        .map((field) => [field.name, required(field.label)]),
    ),
    submit: async (values) => {
      const filled = Object.entries(values).filter(([, value]) => value.trim() !== '');
      await save.mutateAsync(Object.fromEntries(filled));
      toast(`${carrier.name} credentials saved`);
      onClose();
    },
  });
  return (
    <Dialog title={`${carrier.name} credentials`} onClose={onClose}>
      <form onSubmit={(event) => void form.onSubmit(event)} noValidate>
        <p>
          Stored encrypted and never shown again.
          {account && ' Saving replaces all stored values, so fill in every field you use.'}
        </p>
        <FormError error={form.failure} />
        {carrier.credentialFields.map((field) => (
          <TextField
            key={field.name}
            label={field.label}
            type={field.secret ? 'password' : 'text'}
            autoComplete="off"
            optional={!field.required}
            hint={
              field.help ??
              (account?.configuredFields.includes(field.name) ? 'A value is stored.' : undefined)
            }
            {...form.field(field.name)}
          />
        ))}
        <label className="tick">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => {
              setEnabled(event.target.checked);
            }}
          />
          Track with this carrier
        </label>
        <footer className="dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" look="primary" busy={form.busy}>
            Save credentials
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}

function AccountDetails({ carrier, account }: { carrier: Carrier; account: CarrierAccount }) {
  const [dialog, setDialog] = useState<'rotate' | 'remove' | null>(null);
  const params = { path: { carrier: carrier.code } };
  const rotate = useAction(
    () => unwrap(api.POST('/carrier-accounts/{carrier}/rotate-inbound-key', { params })),
    REFRESHES,
  );
  const remove = useAction(
    () => unwrap(api.DELETE('/carrier-accounts/{carrier}', { params })),
    REFRESHES,
  );
  const close = () => {
    setDialog(null);
  };
  return (
    <div className="account-details">
      {account.inboundWebhookUrl && (
        <div className="secret">
          <span className="eyebrow">Inbound webhook URL, keep it private</span>
          <code>{account.inboundWebhookUrl}</code>
          <CopyButton value={account.inboundWebhookUrl} label="Copy URL" />
        </div>
      )}
      {account.simulatorWebhookSecret && (
        <div className="secret">
          <span className="eyebrow">Signing secret for your own test webhooks</span>
          <code>{account.simulatorWebhookSecret}</code>
          <CopyButton value={account.simulatorWebhookSecret} label="Copy secret" />
        </div>
      )}
      <p className="muted">{VERIFICATION[account.webhookVerification]}</p>
      <div className="button-row">
        {account.inboundWebhookUrl && (
          <Button
            small
            onClick={() => {
              setDialog('rotate');
            }}
          >
            Replace the URL
          </Button>
        )}
        {!account.managed && (
          <Button
            small
            onClick={() => {
              setDialog('remove');
            }}
          >
            Remove credentials
          </Button>
        )}
      </div>
      {dialog === 'rotate' && (
        <ConfirmDialog
          title="Replace the inbound URL?"
          confirmLabel="Replace URL"
          onConfirm={async () => {
            await rotate.mutateAsync(undefined);
            toast('New URL created');
          }}
          onClose={close}
        >
          <p>
            The current URL stops working at once. Enter the new one at {carrier.name} to keep
            receiving webhooks.
          </p>
        </ConfirmDialog>
      )}
      {dialog === 'remove' && (
        <ConfirmDialog
          title={`Remove the ${carrier.name} credentials?`}
          confirmLabel="Remove credentials"
          onConfirm={async () => {
            await remove.mutateAsync(undefined);
            toast('Credentials removed');
          }}
          onClose={close}
        >
          <p>Shipments of this carrier stay, but they are no longer updated.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function CarrierItem({
  carrier,
  account,
  owner,
  demo,
}: {
  carrier: Carrier;
  account: CarrierAccount | undefined;
  owner: boolean;
  demo: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const state = readiness(carrier, account);
  const configurable = carrier.availability === 'AVAILABLE' && !(account?.managed ?? false);
  const ways = [
    carrier.capabilities.polling && 'polling',
    carrier.capabilities.webhooks && 'webhooks',
  ].filter(Boolean);
  return (
    <li className="carrier" data-stub={carrier.availability === 'STUB'}>
      <div className="carrier-main">
        <h2>{carrier.name}</h2>
        <p className="status">
          <span className="mark" data-tone={state.tone} aria-hidden="true" />
          {state.text}
        </p>
        {carrier.pausedUntil && (
          <p className="muted">
            Next try <RelativeTime iso={carrier.pausedUntil} />
          </p>
        )}
      </div>
      <div className="carrier-info">
        {carrier.availability === 'STUB' ? (
          <p>
            There is no public documentation to build this adapter from. It is listed so that the
            gap is visible, and it always answers “not configured”.
          </p>
        ) : (
          <p>
            Updates by {ways.join(' and ')}, up to {carrier.capabilities.batchSize}{' '}
            {carrier.capabilities.batchSize === 1 ? 'number' : 'numbers'} per request.{' '}
            {carrier.documentationUrl && (
              <a href={carrier.documentationUrl} target="_blank" rel="noopener noreferrer">
                Carrier documentation
              </a>
            )}
          </p>
        )}
        {account && <AccountDetails carrier={carrier} account={account} />}
      </div>
      {owner && configurable && (
        <div className="carrier-action">
          <Button
            disabled={demo}
            onClick={() => {
              setEditing(true);
            }}
          >
            {account ? 'Replace credentials' : 'Add credentials'}
          </Button>
          {demo && <small>Not available in the demo</small>}
        </div>
      )}
      {editing && (
        <CredentialsDialog
          carrier={carrier}
          account={account}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </li>
  );
}

export function CarriersPage() {
  const { can, tenant } = useAccount();
  const owner = can('carrierAccounts.manage');
  const carriers = useQuery(queries.carriers());
  const accounts = useQuery(queries.carrierAccounts(owner));
  return (
    <>
      <PageHeader title="Carriers">
        {owner
          ? 'A carrier is used for tracking as soon as its credentials are stored.'
          : 'Owners of this workspace manage the credentials.'}
      </PageHeader>
      <QueryView query={carriers}>
        {({ data }) => (
          <ul className="panel carriers">
            {data.map((carrier) => (
              <CarrierItem
                key={carrier.code}
                carrier={carrier}
                account={accounts.data?.data.find((item) => item.carrier.code === carrier.code)}
                owner={owner}
                demo={tenant.isDemo}
              />
            ))}
          </ul>
        )}
      </QueryView>
      {accounts.error && (
        <p className="stale-notice" role="status">
          The stored accounts could not be loaded.{' '}
          <button type="button" className="link" onClick={() => void accounts.refetch()}>
            Try again
          </button>
        </p>
      )}
    </>
  );
}
