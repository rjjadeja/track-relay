import { setupWorker } from 'msw/browser';
import type { Role } from '../api/types';
import { MockDb } from './db';
import { createHandlers } from './handlers';

/**
 * Variants for looking at special states: open the page with ?mock=empty, ?mock=viewer or
 * ?mock=own, which is a normal workspace instead of the demo.
 */
function optionsFromAddress() {
  const variant = new URLSearchParams(window.location.search).get('mock');
  const role: Role = variant === 'viewer' ? 'VIEWER' : 'OWNER';
  return { role, empty: variant === 'empty', demo: variant === null };
}

export async function startMockWorker(): Promise<void> {
  const worker = setupWorker(...createHandlers(new MockDb(optionsFromAddress())));
  await worker.start({ onUnhandledFrame: 'bypass', quiet: true });
}
