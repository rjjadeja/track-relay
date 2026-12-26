import { useSyncExternalStore, type ReactNode } from 'react';
import { serverStatus } from '../api/transport';
import { useNow } from '../lib/useNow';
import { Button } from './Button';

function useElapsed(since: number | null): number {
  const now = useNow();
  return since === null ? 0 : Math.max(0, Math.floor((now - since) / 1000));
}

const USUAL_SECONDS = 90;

function Waking({ since }: { since: number | null }) {
  const elapsed = useElapsed(since);
  return (
    <>
      <h1>Waking the server, this can take about a minute</h1>
      <p>
        {elapsed < USUAL_SECONDS
          ? 'It goes to sleep when nobody has used it for a while. This page continues by itself as soon as it answers.'
          : 'It takes longer than usual today. Please leave this page open, it continues by itself.'}
      </p>
      <p className="elapsed" aria-hidden="true">
        {elapsed} s
      </p>
    </>
  );
}

const retry = () => {
  serverStatus.markWaking();
};

/**
 * Covers the page while the first answer is missing. When the server falls asleep later, the
 * page stays readable and a bar at the top explains the wait.
 */
export function ServerGate({ children }: { children: ReactNode }) {
  const server = useSyncExternalStore(serverStatus.subscribe, serverStatus.get);
  const down = server.state === 'waking' || server.state === 'unreachable';
  const waking = server.state === 'waking';
  return (
    <>
      {down && server.seen && (
        <div className="server-bar" role="status">
          {waking ? (
            'Waking the server, this can take about a minute.'
          ) : (
            <>
              The server does not answer.{' '}
              <button type="button" className="link" onClick={retry}>
                Try again
              </button>
            </>
          )}
        </div>
      )}
      {down && !server.seen && (
        <div className="server-cover" role="status">
          <span className={waking ? 'runner' : 'runner halted'} aria-hidden="true" />
          {waking ? (
            <Waking since={server.wakingSince} />
          ) : (
            <>
              <h1>The server does not answer</h1>
              <p>It did not wake up within five minutes. It may be under maintenance.</p>
              <Button
                look="primary"
                onClick={() => {
                  window.location.reload();
                }}
              >
                Try again
              </Button>
            </>
          )}
        </div>
      )}
      <div className="server-content" hidden={down && !server.seen}>
        {children}
      </div>
    </>
  );
}
