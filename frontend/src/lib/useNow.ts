import { useSyncExternalStore } from 'react';

let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  timer ??= setInterval(() => {
    now = Date.now();
    listeners.forEach((notify) => {
      notify();
    });
  }, 1_000);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

function snapshot(): number {
  // Without a running timer the stored value can be old.
  if (timer === undefined && Date.now() - now > 1_000) now = Date.now();
  return now;
}

/** One shared clock, so all relative times on a page change together. */
export const useNow = (): number => useSyncExternalStore(subscribe, snapshot);
