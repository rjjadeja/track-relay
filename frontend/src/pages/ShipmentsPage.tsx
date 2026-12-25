import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { queries } from '../api/queries';
import type { CanonicalStatus, InsightType, ShipmentQuery } from '../api/types';
import { useAccount } from '../auth/useSession';
import { Button, LinkButton } from '../components/Button';
import { FilterSelect } from '../components/Field';
import { PageHeader } from '../components/PageHeader';
import { Pager } from '../components/Pager';
import { ShipmentTable } from '../components/ShipmentTable';
import { EmptyState, QueryView } from '../components/States';
import { useCarrierOptions } from '../components/useCarrierOptions';
import { ALL_STATUSES, STATUS_LABEL } from '../lib/status';
import { oneOf, useFilters } from '../lib/useFilters';
import { usePager } from '../lib/usePager';
import { RegisterDialog } from './shipments/RegisterDialog';

const FILTERS = ['q', 'status', 'carrier', 'insight', 'from', 'to'] as const;
const INSIGHTS: [InsightType, string][] = [
  ['STUCK', 'Stuck'],
  ['FAILED_DELIVERY', 'Failed delivery'],
];
const PAGE_SIZE = 20;

/** Dates are whole days of the reader. The end of the API range is exclusive. */
function dayStart(day: string, offset = 0): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const date = new Date(`${day}T00:00:00`);
  if (Number.isNaN(date.getTime())) return undefined;
  date.setDate(date.getDate() + offset);
  return date.toISOString();
}

export function toShipmentQuery(
  values: Record<(typeof FILTERS)[number], string>,
  cursor: string | undefined,
): ShipmentQuery {
  const status = values.status
    .split(',')
    .map((item) => oneOf(item, ALL_STATUSES))
    .filter((item): item is CanonicalStatus => item !== undefined);
  const insight = oneOf<InsightType>(values.insight, ['STUCK', 'FAILED_DELIVERY']);
  const createdFrom = dayStart(values.from);
  const createdTo = dayStart(values.to, 1);
  return {
    limit: PAGE_SIZE,
    ...(values.q.trim().length >= 2 && { q: values.q.trim() }),
    ...(status.length > 0 && { status }),
    ...(values.carrier !== '' && { carrier: values.carrier }),
    ...(insight && { insight }),
    ...(createdFrom && { createdFrom }),
    ...(createdTo && { createdTo }),
    ...(cursor !== undefined && { cursor }),
  };
}

function SearchBox({ value, onSearch }: { value: string; onSearch: (value: string) => void }) {
  const [text, setText] = useState(value);
  const [applied, setApplied] = useState(value);
  if (value !== applied) {
    setApplied(value);
    setText(value);
  }
  useEffect(() => {
    if (text === value) return;
    const timer = setTimeout(() => {
      onSearch(text);
    }, 350);
    return () => {
      clearTimeout(timer);
    };
  }, [text, value, onSearch]);
  return (
    <input
      type="search"
      className="search"
      aria-label="Search by start of the tracking number or exact reference"
      placeholder="Tracking number or exact reference"
      value={text}
      onChange={(event) => {
        setText(event.target.value);
      }}
    />
  );
}

export function ShipmentsPage() {
  const { can } = useAccount();
  const filters = useFilters([...FILTERS, 'register']);
  const { values, set } = filters;
  const { register, ...listFilters } = values;
  const pager = usePager(JSON.stringify(listFilters));
  const shipments = useQuery(queries.shipments(toShipmentQuery(listFilters, pager.cursor)));
  const carriers = useCarrierOptions();
  const filtered = FILTERS.some((name) => values[name] !== '');
  const mayWrite = can('shipments.write');

  return (
    <>
      <PageHeader
        title="Shipments"
        actions={
          mayWrite && (
            <Button
              look="primary"
              icon="plus"
              onClick={() => {
                set('register', '1');
              }}
            >
              Register shipments
            </Button>
          )
        }
      />
      <section className="panel" aria-label="Shipment list">
        <div className="filters" role="search">
          <SearchBox
            value={values.q}
            onSearch={(value) => {
              set('q', value);
            }}
          />
          <FilterSelect
            label="Status"
            value={values.status}
            options={ALL_STATUSES.map((status) => [status, STATUS_LABEL[status]] as const)}
            onValue={(value) => {
              set('status', value);
            }}
          />
          <FilterSelect
            label="Carrier"
            value={values.carrier}
            options={carriers}
            onValue={(value) => {
              set('carrier', value);
            }}
          />
          <FilterSelect
            label="Attention"
            value={values.insight}
            options={INSIGHTS}
            onValue={(value) => {
              set('insight', value);
            }}
          />
          <span className="date-range">
            <label>
              Registered from
              <input
                type="date"
                value={values.from}
                max={values.to || undefined}
                onChange={(event) => {
                  set('from', event.target.value);
                }}
              />
            </label>
            <label>
              to
              <input
                type="date"
                value={values.to}
                min={values.from || undefined}
                onChange={(event) => {
                  set('to', event.target.value);
                }}
              />
            </label>
          </span>
          {filtered && (
            <Button look="quiet" small onClick={filters.clear}>
              Clear filters
            </Button>
          )}
        </div>
        <QueryView query={shipments}>
          {({ data, page }) =>
            data.length === 0 ? (
              filtered ? (
                <EmptyState title="No shipment matches these filters">
                  <Button onClick={filters.clear}>Clear filters</Button>
                </EmptyState>
              ) : (
                <EmptyState title="No shipments yet">
                  <p>Register a tracking number, or try a simulated journey first.</p>
                  {mayWrite && <LinkButton to="/simulator">Open the simulator</LinkButton>}
                </EmptyState>
              )
            ) : (
              <>
                <ShipmentTable shipments={data} caption="Shipments, newest first" />
                <Pager page={page} pager={pager} count={data.length} />
              </>
            )
          }
        </QueryView>
      </section>
      {register !== '' && mayWrite && (
        <RegisterDialog
          onClose={() => {
            set('register', '');
          }}
        />
      )}
    </>
  );
}
