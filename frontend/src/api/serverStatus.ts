/**
 * The API runs on a host that sleeps when idle. This store knows whether it answers, and
 * polls /health while it wakes up so that waiting requests can continue on their own.
 */
export type ServerState = 'unknown' | 'ready' | 'waking' | 'unreachable';

export const SLOW_FIRST_ANSWER_MS = 3_000;
const HEALTH_INTERVAL_MS = 3_000;
const HEALTH_TIMEOUT_MS = 10_000;
/** Most starts take about a minute. Now and then the host needs several tries. */
const GIVE_UP_AFTER_MS = 300_000;

export interface ServerSnapshot {
  state: ServerState;
  /** True once any request succeeded, so a later sleep does not hide the page. */
  seen: boolean;
  wakingSince: number | null;
}

type HealthProbe = (signal: AbortSignal) => Promise<boolean>;

export class ServerStatus {
  private snapshot: ServerSnapshot = { state: 'unknown', seen: false, wakingSince: null };
  private readonly listeners = new Set<() => void>();
  private run = 0;

  constructor(private readonly probe: HealthProbe) {}

  readonly get = (): ServerSnapshot => this.snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  markReady(): void {
    if (this.snapshot.state === 'ready') return;
    this.run += 1;
    this.set({ state: 'ready', seen: true, wakingSince: null });
  }

  /** Starts polling /health. Does nothing while a round of polling is already running. */
  markWaking(): void {
    if (this.snapshot.state === 'waking') return;
    this.run += 1;
    this.set({ ...this.snapshot, state: 'waking', wakingSince: Date.now() });
    void this.poll(this.run);
  }

  /** Resolves with true when the server answers, with false when polling gave up. */
  settled(): Promise<boolean> {
    if (this.snapshot.state !== 'waking') return Promise.resolve(this.snapshot.state === 'ready');
    return new Promise((resolve) => {
      const unsubscribe = this.subscribe(() => {
        if (this.snapshot.state === 'waking') return;
        unsubscribe();
        resolve(this.snapshot.state === 'ready');
      });
    });
  }

  reset(): void {
    this.run += 1;
    this.set({ state: 'unknown', seen: false, wakingSince: null });
  }

  private async poll(run: number): Promise<void> {
    const deadline = Date.now() + GIVE_UP_AFTER_MS;
    while (run === this.run) {
      const startedAt = Date.now();
      const healthy = await this.probe(AbortSignal.timeout(HEALTH_TIMEOUT_MS)).catch(() => false);
      if (run !== this.run) return;
      if (healthy) {
        this.markReady();
        return;
      }
      if (Date.now() >= deadline) {
        this.set({ ...this.snapshot, state: 'unreachable' });
        return;
      }
      const wait = Math.max(0, HEALTH_INTERVAL_MS - (Date.now() - startedAt));
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }

  private set(next: ServerSnapshot): void {
    this.snapshot = next;
    this.listeners.forEach((listener) => {
      listener();
    });
  }
}
