import { useQuery } from '@tanstack/react-query';
import { useState, type SyntheticEvent } from 'react';
import { api, unwrap } from '../api/client';
import { toApiError, type ApiError } from '../api/errors';
import { queries, useAction } from '../api/queries';
import type { Scenario, ScenarioInfo } from '../api/types';
import { useAccount } from '../auth/useSession';
import { Button } from '../components/Button';
import { PageHeader } from '../components/PageHeader';
import { ShipmentTable } from '../components/ShipmentTable';
import { EmptyState, FormError, QueryView } from '../components/States';
import { toast } from '../components/toast';
import { formatDuration } from '../lib/format';
import { SCENARIO_STATUSES, STATUS_LABEL } from '../lib/status';

type Channel = 'BOTH' | 'POLL' | 'WEBHOOK';

const SPEEDS = [60, 360, 720, 1440];
const CHANNELS: Record<Channel, string> = {
  BOTH: 'Polling and webhooks',
  POLL: 'Polling only',
  WEBHOOK: 'Webhooks only',
};

const realMinutes = (scenario: ScenarioInfo, speed: number) =>
  Math.round((scenario.journeyHours * 60) / speed);

function ScenarioOption({
  scenario,
  speed,
  checked,
  onChoose,
}: {
  scenario: ScenarioInfo;
  speed: number;
  checked: boolean;
  onChoose: () => void;
}) {
  return (
    <label className={checked ? 'scenario on' : 'scenario'}>
      <input
        type="radio"
        name="scenario"
        value={scenario.code}
        checked={checked}
        onChange={onChoose}
      />
      <span className="scenario-text">
        <strong>{scenario.name}</strong>
        <span>{scenario.description}</span>
      </span>
      <span className="scenario-line" aria-hidden="true">
        {SCENARIO_STATUSES[scenario.code].map((status, index) => (
          <i key={index} data-status={status} />
        ))}
      </span>
      <span className="scenario-end">
        Ends as {STATUS_LABEL[scenario.finalStatus].toLowerCase()}
        <small>about {formatDuration(realMinutes(scenario, speed) * 60)}</small>
      </span>
    </label>
  );
}

function SimulatorForm({ scenarios }: { scenarios: ScenarioInfo[] }) {
  const [scenario, setScenario] = useState<Scenario>('NORMAL_DELIVERY');
  const [count, setCount] = useState(1);
  const [speed, setSpeed] = useState(720);
  const [channel, setChannel] = useState<Channel>('BOTH');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const create = useAction(
    () =>
      unwrap(
        api.POST('/simulator/shipments', {
          body: {
            scenario,
            count,
            timeScale: speed,
            channel,
            ...(reference.trim() !== '' && { reference: reference.trim() }),
          },
        }),
      ),
    ['shipments', 'summary'],
  );
  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setError(null);
    try {
      const { data } = await create.mutateAsync(undefined);
      toast(data.length === 1 ? 'The parcel is on its way' : `${data.length} parcels on their way`);
    } catch (reason) {
      setError(toApiError(reason));
    }
  };
  return (
    <form className="panel simulator" onSubmit={(event) => void submit(event)}>
      <fieldset className="scenarios">
        <legend>What should happen to the parcel?</legend>
        {scenarios.map((item) => (
          <ScenarioOption
            key={item.code}
            scenario={item}
            speed={speed}
            checked={item.code === scenario}
            onChoose={() => {
              setScenario(item.code);
            }}
          />
        ))}
      </fieldset>
      <div className="simulator-options">
        <label>
          Parcels
          <select
            value={count}
            onChange={(event) => {
              setCount(Number(event.target.value));
            }}
          >
            {Array.from({ length: 10 }, (_, index) => (
              <option key={index}>{index + 1}</option>
            ))}
          </select>
        </label>
        <label>
          Speed
          <select
            value={speed}
            onChange={(event) => {
              setSpeed(Number(event.target.value));
            }}
          >
            {SPEEDS.map((value) => (
              <option key={value} value={value}>
                {value}×, one hour takes {formatDuration(3600 / value)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Updates arrive by
          <select
            value={channel}
            onChange={(event) => {
              setChannel(event.target.value as Channel);
            }}
          >
            {(Object.keys(CHANNELS) as Channel[]).map((value) => (
              <option key={value} value={value}>
                {CHANNELS[value]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Reference
          <input
            value={reference}
            maxLength={100}
            placeholder="Optional"
            onChange={(event) => {
              setReference(event.target.value);
            }}
          />
        </label>
        <Button type="submit" look="primary" busy={create.isPending}>
          {count === 1 ? 'Send the parcel' : `Send ${count} parcels`}
        </Button>
      </div>
      <FormError error={error} />
    </form>
  );
}

export function SimulatorPage() {
  const { can } = useAccount();
  const scenarios = useQuery(queries.scenarios());
  const recent = useQuery(queries.shipments({ carrier: 'simulator', limit: 5 }));
  return (
    <>
      <PageHeader title="Simulator">
        Sends made up parcels through the same path as real ones: polling, signed webhooks, status
        mapping and alerts.
      </PageHeader>
      {can('shipments.write') ? (
        <QueryView query={scenarios}>{({ data }) => <SimulatorForm scenarios={data} />}</QueryView>
      ) : (
        <section className="panel">
          <EmptyState title="Viewers cannot send parcels">
            <p>You can still follow the ones below. Owners and operators can create new ones.</p>
          </EmptyState>
        </section>
      )}
      <section className="panel" aria-labelledby="recent-title">
        <header>
          <h2 id="recent-title">Newest simulated parcels</h2>
        </header>
        <QueryView query={recent}>
          {({ data }) =>
            data.length === 0 ? (
              <EmptyState title="No simulated parcels yet" />
            ) : (
              <ShipmentTable shipments={data} caption="Newest simulated shipments" />
            )
          }
        </QueryView>
      </section>
    </>
  );
}
