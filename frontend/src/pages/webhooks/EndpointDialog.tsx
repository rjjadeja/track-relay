import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, unwrap } from '../../api/client';
import { queries, useAction } from '../../api/queries';
import type { WebhookEndpoint, WebhookEndpointSecret, WebhookEventType } from '../../api/types';
import { useAccount } from '../../auth/useSession';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { TextField } from '../../components/Field';
import { FormError } from '../../components/States';
import { toast } from '../../components/toast';
import { useForm } from '../../lib/useForm';
import { httpsUrl, type Check } from '../../lib/validation';

const EVENTS: { type: WebhookEventType; help: string }[] = [
  { type: 'shipment.status_changed', help: 'The status of a shipment changed' },
  { type: 'shipment.stuck', help: 'A shipment was silent for too long' },
];

interface Props {
  endpoint?: WebhookEndpoint;
  onCreated?: (secret: WebhookEndpointSecret) => void;
  onClose: () => void;
}

export function EndpointDialog({ endpoint, onCreated, onClose }: Props) {
  const { tenant } = useAccount();
  const receiver = useQuery(queries.testReceiver());
  const receiverUrl = receiver.data?.url;
  const [events, setEvents] = useState<WebhookEventType[]>(
    endpoint?.events ?? ['shipment.status_changed'],
  );
  const [eventError, setEventError] = useState(false);

  const save = useAction(
    async (body: { url: string; description: string }) => {
      if (endpoint) {
        const description = body.description === '' ? null : body.description;
        await unwrap(
          api.PATCH('/webhook-endpoints/{id}', {
            params: { path: { id: endpoint.id } },
            body: { url: body.url, description, events },
          }),
        );
        return null;
      }
      return unwrap(
        api.POST('/webhook-endpoints', {
          body: {
            url: body.url,
            events,
            ...(body.description !== '' && { description: body.description }),
          },
        }),
      );
    },
    ['endpoints'],
  );

  // The receiver of a local installation runs on http, which the API allows only for itself.
  const checkUrl: Check = (value) => (value.trim() === receiverUrl ? null : httpsUrl(value));
  const form = useForm({
    initial: { url: endpoint?.url ?? '', description: endpoint?.description ?? '' },
    checks: { url: checkUrl },
    submit: async (values) => {
      if (events.length === 0) {
        setEventError(true);
        return;
      }
      const created = await save.mutateAsync({
        url: values.url.trim(),
        description: values.description.trim(),
      });
      onClose();
      if (created) onCreated?.(created);
      else toast('Endpoint updated');
    },
  });

  const toggle = (type: WebhookEventType, on: boolean) => {
    setEventError(false);
    setEvents((current) => (on ? [...current, type] : current.filter((item) => item !== type)));
  };

  return (
    <Dialog title={endpoint ? 'Edit endpoint' : 'Add endpoint'} onClose={onClose}>
      <form onSubmit={(event) => void form.onSubmit(event)} noValidate>
        <FormError error={form.failure} />
        <TextField
          label="URL"
          type="url"
          autoComplete="off"
          maxLength={2048}
          placeholder="https://example.com/hooks/track-relay"
          hint={
            tenant.isDemo
              ? 'The demo sends only to its own test receiver.'
              : 'A public https address on port 443.'
          }
          {...form.field('url')}
        />
        {receiverUrl && form.values.url !== receiverUrl && (
          <Button
            small
            onClick={() => {
              form.setValue('url', receiverUrl);
            }}
          >
            Use the test receiver
          </Button>
        )}
        <TextField label="Description" optional maxLength={200} {...form.field('description')} />
        <fieldset className="ticks">
          <legend>Send when</legend>
          {EVENTS.map(({ type, help }) => (
            <label key={type} className="tick">
              <input
                type="checkbox"
                checked={events.includes(type)}
                onChange={(event) => {
                  toggle(type, event.target.checked);
                }}
              />
              <span>
                {help} <code>{type}</code>
              </span>
            </label>
          ))}
          {eventError && (
            <p className="field-error" role="alert">
              Choose at least one event.
            </p>
          )}
        </fieldset>
        <footer className="dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" look="primary" busy={form.busy}>
            {endpoint ? 'Save changes' : 'Add endpoint'}
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}
