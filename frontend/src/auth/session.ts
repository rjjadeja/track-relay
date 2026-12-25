import { errorFromResponse } from '../api/errors';
import { API_BASE, transport } from '../api/transport';
import type { Session, Tenant, User } from '../api/types';

const STORAGE_KEY = 'track-relay.refresh-token';

export type SessionState =
  | { status: 'loading' }
  | { status: 'failed'; error: unknown }
  | { status: 'signed-out'; expired: boolean }
  | { status: 'signed-in'; user: User; tenant: Tenant };

/**
 * Keeps the access token in memory and the refresh token in localStorage. Refresh tokens work
 * once, so every caller that needs a new access token shares one refresh request.
 */
export class SessionStore {
  private state: SessionState;
  private accessToken: string | null = null;
  private refreshing: Promise<string> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor() {
    this.state = this.storedToken()
      ? { status: 'loading' }
      : { status: 'signed-out', expired: false };
    window.addEventListener('storage', (event) => {
      if (event.key === STORAGE_KEY && event.newValue === null) this.clear(false);
    });
  }

  readonly get = (): SessionState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  token(): string | null {
    return this.accessToken;
  }

  storedToken(): string | null {
    return localStorage.getItem(STORAGE_KEY);
  }

  start(session: Session): void {
    this.accessToken = session.accessToken;
    localStorage.setItem(STORAGE_KEY, session.refreshToken);
    this.set({ status: 'signed-in', user: session.user, tenant: session.tenant });
  }

  clear(expired: boolean): void {
    this.accessToken = null;
    localStorage.removeItem(STORAGE_KEY);
    this.set({ status: 'signed-out', expired });
  }

  /** Restores the session after a page load. */
  async restore(): Promise<void> {
    if (this.state.status === 'failed') this.set({ status: 'loading' });
    if (this.state.status !== 'loading') return;
    try {
      await this.refresh();
    } catch (error) {
      if (this.get().status === 'loading') this.set({ status: 'failed', error });
    }
  }

  refresh(): Promise<string> {
    this.refreshing ??= this.requestRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async requestRefresh(): Promise<string> {
    const refreshToken = this.storedToken();
    const response = await transport(
      new Request(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: refreshToken ?? '' }),
      }),
    );
    if (response.ok) {
      const session = (await response.json()) as Session;
      this.start(session);
      return session.accessToken;
    }
    if (response.status === 401 || response.status === 400) {
      // Another tab may have rotated the token while this request was on its way.
      const current = this.storedToken();
      if (current !== null && current !== refreshToken) return this.requestRefresh();
      this.clear(true);
    }
    throw errorFromResponse(response, await response.json().catch(() => null));
  }

  private set(next: SessionState): void {
    this.state = next;
    this.listeners.forEach((listener) => {
      listener();
    });
  }
}

export const sessionStore = new SessionStore();
