import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, unwrap } from '../api/client';
import { toApiError } from '../api/errors';
import { queries, useAction } from '../api/queries';
import type { CanonicalStatus, MappingQuery, MappingSource, StatusMapping } from '../api/types';
import { useAccount } from '../auth/useSession';
import { Button } from '../components/Button';
import { FilterSelect } from '../components/Field';
import { PageHeader } from '../components/PageHeader';
import { Pager } from '../components/Pager';
import { EmptyState, QueryView } from '../components/States';
import { StatusText } from '../components/Status';
import { toast } from '../components/toast';
import { useCarrierOptions } from '../components/useCarrierOptions';
import { formatCount, formatConfidence } from '../lib/format';
import { ALL_STATUSES, MAPPING_SOURCE, STATUS_LABEL } from '../lib/status';
import { oneOf, useFilters } from '../lib/useFilters';
import { usePager } from '../lib/usePager';

const TABS = {
  unrecognised: { label: 'Unrecognised', query: { reviewed: false, status: 'UNKNOWN' } },
  review: { label: 'All to review', query: { reviewed: false } },
  all: { label: 'All phrases', query: {} },
} satisfies Record<string, { label: string; query: MappingQuery }>;
type Tab = keyof typeof TABS;
const TAB_NAMES = Object.keys(TABS) as Tab[];

const EMPTY: Record<Tab, { title: string; text: string }> = {
  unrecognised: {
    title: 'Every phrase is recognised',
    text: 'New wording that no rule or model understands will wait here for you.',
  },
  review: {
    title: 'Nothing to review',
    text: 'Phrases classified by the language model appear here until someone confirms them.',
  },
  all: {
    title: 'No phrases yet',
    text: 'Phrases are collected as soon as carriers report events.',
  },
};

function Origin({ mapping }: { mapping: StatusMapping }) {
  if (mapping.aiState === 'PENDING') return <>Waiting for the language model</>;
  if (mapping.source === 'HUMAN') return <>Set by {mapping.reviewedBy ?? 'a person'}</>;
  if (mapping.source === 'RULE') return <>{MAPPING_SOURCE.RULE.label}</>;
  if (mapping.suggestedStatus !== null) {
    return (
      <>
        Model suggests {STATUS_LABEL[mapping.suggestedStatus].toLowerCase()},{' '}
        {formatConfidence(mapping.confidence)} sure
      </>
    );
  }
  return <>Model, {formatConfidence(mapping.confidence)} sure</>;
}

function MappingRow({ mapping, mayWrite }: { mapping: StatusMapping; mayWrite: boolean }) {
  const [choice, setChoice] = useState<CanonicalStatus>(mapping.suggestedStatus ?? mapping.status);
  const save = useAction(
    (status: CanonicalStatus) =>
      unwrap(
        api.PUT('/status-mappings/{id}', {
          params: { path: { id: mapping.id } },
          body: { status },
        }),
      ),
    ['mappings', 'summary', 'shipments', 'insights'],
  );
  const run = async () => {
    try {
      const result = await save.mutateAsync(choice);
      toast(
        result.reapply === 'QUEUED'
          ? `Saved. Updating ${formatCount(result.affectedEvents)} past events in the background.`
          : 'Confirmed. Nothing else changes.',
      );
    } catch (error) {
      toast(toApiError(error).detail, 'problem');
    }
  };
  const unchanged = choice === mapping.status;
  return (
    <tr>
      <th scope="row" className="wrap">
        <span className="two-line">
          <code>{mapping.example}</code>
          <small>
            {mapping.carrier.name}, {formatCount(mapping.occurrences)}{' '}
            {mapping.occurrences === 1 ? 'event' : 'events'}
          </small>
        </span>
      </th>
      <td data-label="Counts as">
        <span className="two-line">
          <StatusText status={mapping.status} />
          <small>
            <Origin mapping={mapping} />
          </small>
        </span>
      </td>
      {mayWrite && (
        <td data-label="Correct to">
          <span className="correct">
            <select
              aria-label={`Status for ${mapping.example}`}
              value={choice}
              onChange={(event) => {
                setChoice(event.target.value as CanonicalStatus);
              }}
            >
              {ALL_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABEL[status]}
                </option>
              ))}
            </select>
            <Button
              small
              look={unchanged ? 'plain' : 'primary'}
              busy={save.isPending}
              disabled={unchanged && mapping.reviewed}
              onClick={() => void run()}
            >
              {unchanged ? (mapping.reviewed ? 'Confirmed' : 'Confirm') : 'Save'}
            </Button>
          </span>
        </td>
      )}
    </tr>
  );
}

export function MappingsPage() {
  const { can } = useAccount();
  const mayWrite = can('mappings.write');
  const { values, set, key } = useFilters(['tab', 'carrier', 'source']);
  const tab = oneOf(values.tab, TAB_NAMES) ?? 'unrecognised';
  const source = oneOf<MappingSource>(values.source, ['RULE', 'AI', 'HUMAN']);
  const pager = usePager(key);
  const carriers = useCarrierOptions();
  const mappings = useQuery(
    queries.mappings({
      ...TABS[tab].query,
      ...(values.carrier !== '' && { carrier: values.carrier }),
      ...(tab === 'all' && source && { source }),
      ...(pager.cursor !== undefined && { cursor: pager.cursor }),
    } as MappingQuery),
  );
  return (
    <>
      <PageHeader title="Status mapping">
        What each carrier phrase means. A correction applies to this workspace, to future events and
        to past ones.
      </PageHeader>
      <section className="panel" aria-label="Phrases">
        <div className="filters">
          <div className="segmented" role="group" aria-label="Phrases to show">
            {TAB_NAMES.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={name === tab}
                onClick={() => {
                  set('tab', name === 'unrecognised' ? '' : name);
                }}
              >
                {TABS[name].label}
              </button>
            ))}
          </div>
          <FilterSelect
            label="Carrier"
            value={values.carrier}
            options={carriers}
            onValue={(value) => {
              set('carrier', value);
            }}
          />
          {tab === 'all' && (
            <FilterSelect
              label="Set by"
              value={source ?? ''}
              options={[
                ['RULE', 'Rule'],
                ['AI', 'Model'],
                ['HUMAN', 'Person'],
              ]}
              onValue={(value) => {
                set('source', value);
              }}
            />
          )}
        </div>
        <QueryView query={mappings}>
          {({ data, page }) =>
            data.length === 0 ? (
              <EmptyState title={EMPTY[tab].title}>
                <p>{EMPTY[tab].text}</p>
              </EmptyState>
            ) : (
              <>
                <div className="table-scroll">
                  <table className="data stack">
                    <caption className="visually-hidden">Carrier phrases and their status</caption>
                    <thead>
                      <tr>
                        <th scope="col">The carrier writes</th>
                        <th scope="col">Counts as</th>
                        {mayWrite && <th scope="col">Correct to</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {data.map((mapping) => (
                        <MappingRow
                          key={`${mapping.id}-${mapping.status}-${mapping.reviewed}`}
                          mapping={mapping}
                          mayWrite={mayWrite}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pager page={page} pager={pager} count={data.length} />
              </>
            )
          }
        </QueryView>
      </section>
    </>
  );
}
