import { useSyncExternalStore } from 'react';
import { roleCan, type Action } from '../lib/permissions';
import type { Tenant, User } from '../api/types';
import { sessionStore, type SessionState } from './session';

export const useSessionState = (): SessionState =>
  useSyncExternalStore(sessionStore.subscribe, sessionStore.get);

/** For components inside the signed in area. */
export function useAccount(): { user: User; tenant: Tenant; can: (action: Action) => boolean } {
  const session = useSessionState();
  if (session.status !== 'signed-in') throw new Error('useAccount needs a signed in session');
  const { user, tenant } = session;
  return { user, tenant, can: (action) => roleCan(user.role, action) };
}
