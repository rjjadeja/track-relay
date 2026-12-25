import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, unwrap } from '../../api/client';
import { useAction } from '../../api/queries';
import type { BatchResult, CarrierCandidate, Shipment, ShipmentCreate } from '../../api/types';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { SelectField, TextArea, TextField } from '../../components/Field';
import { FormError } from '../../components/States';
import { toast } from '../../components/toast';
import { useCarrierOptions } from '../../components/useCarrierOptions';
import { useForm, type FieldProps } from '../../lib/useForm';
import {
  MAX_BATCH,
  normaliseTrackingNumber,
  parseBatch,
  trackingNumber,
} from '../../lib/validation';

function useSettled(value: string, delayMs: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [value, delayMs]);
  return settled;
}

function Candidates({
  candidates,
  onPick,
}: {
  candidates: CarrierCandidate[];
  onPick: (code: string) => void;
}) {
  return (
    <ul className="candidates">
      {candidates.map(({ carrier, confidence, configured }) => (
        <li key={carrier.code}>
          <Button
            small
            disabled={!configured}
            onClick={() => {
              onPick(carrier.code);
            }}
          >
            {carrier.name}
          </Button>
          <span>
            {Math.round(confidence * 100)}% match{configured ? '' : ', not set up'}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Detection({ number, onPick }: { number: string; onPick: (code: string) => void }) {
  const settled = useSettled(normaliseTrackingNumber(number), 400);
  const valid = trackingNumber(settled) === null;
  const detection = useQuery({
    queryKey: ['detect', settled],
    queryFn: ({ signal }) =>
      unwrap(api.POST('/carriers/detect', { body: { trackingNumber: settled }, signal })),
    enabled: valid,
    staleTime: 60_000,
  });
  if (!valid || !detection.data) return null;
  const { selected, candidates } = detection.data;
  return (
    <div className="detection" aria-live="polite">
      {selected ? (
        <p>
          Recognised as <strong>{selected.name}</strong>.
        </p>
      ) : candidates.length > 0 ? (
        <>
          <p>More than one carrier could own this number. Choose one:</p>
          <Candidates candidates={candidates} onPick={onPick} />
        </>
      ) : (
        <p>The format fits no known carrier. Choose the carrier yourself.</p>
      )}
    </div>
  );
}

function CarrierSelect({ field }: { field: FieldProps }) {
  const carriers = useCarrierOptions(true);
  return (
    <SelectField label="Carrier" {...field}>
      <option value="">Detect from the number</option>
      {carriers.map(([code, name]) => (
        <option key={code} value={code}>
          {name}
        </option>
      ))}
    </SelectField>
  );
}

function SingleForm({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const create = useAction(
    async (body: ShipmentCreate) => {
      const call = api.POST('/shipments', { body });
      const shipment = (await unwrap(call)) as Shipment;
      return { shipment, isNew: (await call).response.status === 201 };
    },
    ['shipments', 'summary'],
  );
  const form = useForm({
    initial: { trackingNumber: '', carrier: '', reference: '', title: '' },
    checks: { trackingNumber },
    submit: async (values) => {
      const { shipment, isNew } = await create.mutateAsync({
        trackingNumber: normaliseTrackingNumber(values.trackingNumber),
        ...(values.carrier !== '' && { carrier: values.carrier }),
        ...(values.reference.trim() !== '' && { reference: values.reference.trim() }),
        ...(values.title.trim() !== '' && { title: values.title.trim() }),
      });
      toast(isNew ? 'Shipment registered' : 'This number was already registered');
      void navigate(`/shipments/${shipment.id}`);
    },
  });
  const pick = (code: string) => {
    form.setValue('carrier', code);
  };
  return (
    <form onSubmit={(event) => void form.onSubmit(event)} noValidate>
      <FormError error={form.failure} />
      {form.failure && form.failure.candidates.length > 0 && (
        <Candidates candidates={form.failure.candidates} onPick={pick} />
      )}
      <TextField
        label="Tracking number"
        className="mono"
        autoComplete="off"
        spellCheck={false}
        {...form.field('trackingNumber')}
      />
      {form.values.carrier === '' && !form.failure && (
        <Detection number={form.values.trackingNumber} onPick={pick} />
      )}
      <CarrierSelect field={form.field('carrier')} />
      <div className="field-row">
        <TextField
          label="Reference"
          optional
          maxLength={100}
          placeholder="Order number"
          {...form.field('reference')}
        />
        <TextField label="Title" optional maxLength={120} {...form.field('title')} />
      </div>
      <footer className="dialog-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" look="primary" busy={form.busy}>
          Register
        </Button>
      </footer>
    </form>
  );
}

function BatchOutcome({
  result,
  sent,
  onClose,
}: {
  result: BatchResult;
  sent: ShipmentCreate[];
  onClose: () => void;
}) {
  const { created, existing, failed } = result.summary;
  return (
    <>
      <p role="status">
        <strong>{created}</strong> registered, <strong>{existing}</strong> already known,{' '}
        <strong>{failed}</strong> failed.
      </p>
      <ul className="batch-results">
        {result.results.map((item) => (
          <li key={item.index} data-outcome={item.outcome}>
            <code>{sent[item.index]?.trackingNumber}</code>
            {item.outcome === 'ERROR' ? (
              <span>{item.error?.detail ?? item.error?.title}</span>
            ) : (
              <span>
                {item.outcome === 'CREATED' ? 'Registered' : 'Already registered'}
                {item.shipment && <Link to={`/shipments/${item.shipment.id}`}>Open</Link>}
              </span>
            )}
          </li>
        ))}
      </ul>
      <footer className="dialog-actions">
        <Button look="primary" onClick={onClose}>
          Done
        </Button>
      </footer>
    </>
  );
}

function BatchForm({ onClose }: { onClose: () => void }) {
  const [outcome, setOutcome] = useState<{ result: BatchResult; sent: ShipmentCreate[] } | null>(
    null,
  );
  const create = useAction(
    (shipments: ShipmentCreate[]) => unwrap(api.POST('/shipments', { body: { shipments } })),
    ['shipments', 'summary'],
  );
  const form = useForm({
    initial: { lines: '', carrier: '' },
    checks: {
      lines: (text) => {
        const { shipments, errors } = parseBatch(text, '');
        const first = errors[0];
        if (first) return first.line > 0 ? `Line ${first.line}: ${first.message}` : first.message;
        return shipments.length === 0 ? 'Enter at least one tracking number.' : null;
      },
    },
    submit: async ({ lines, carrier }) => {
      const { shipments } = parseBatch(lines, carrier);
      const result = await create.mutateAsync(shipments);
      setOutcome({ result: result as BatchResult, sent: shipments });
    },
  });
  if (outcome) return <BatchOutcome {...outcome} onClose={onClose} />;
  const count = parseBatch(form.values.lines, '').shipments.length;
  return (
    <form onSubmit={(event) => void form.onSubmit(event)} noValidate>
      <FormError error={form.failure} />
      <TextArea
        label="Tracking numbers"
        hint={`One per line, with an optional reference after a comma. ${count} of ${MAX_BATCH} entered.`}
        placeholder={'SIMN0000000042, ORDER-1001\nSIMD0000000043'}
        {...form.field('lines')}
      />
      <CarrierSelect field={form.field('carrier')} />
      <footer className="dialog-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" look="primary" busy={form.busy}>
          Register {count > 0 ? count : ''}
        </Button>
      </footer>
    </form>
  );
}

export function RegisterDialog({ onClose }: { onClose: () => void }) {
  const [many, setMany] = useState(false);
  return (
    <Dialog title="Register shipments" onClose={onClose}>
      <div className="segmented" role="group" aria-label="How many">
        <button
          type="button"
          aria-pressed={!many}
          onClick={() => {
            setMany(false);
          }}
        >
          One shipment
        </button>
        <button
          type="button"
          aria-pressed={many}
          onClick={() => {
            setMany(true);
          }}
        >
          Up to {MAX_BATCH}
        </button>
      </div>
      {many ? <BatchForm onClose={onClose} /> : <SingleForm onClose={onClose} />}
    </Dialog>
  );
}
