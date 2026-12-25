import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { sessionStore } from '../../auth/session';
import { useSessionState } from '../../auth/useSession';

export interface LoginLocationState {
  from?: string;
  expired?: boolean;
}

/** Leaves the sign in pages as soon as there is a session, also one from an earlier visit. */
export function useSignedInRedirect(): LoginLocationState {
  const session = useSessionState();
  const navigate = useNavigate();
  const state = (useLocation().state ?? {}) as LoginLocationState;
  const target = state.from ?? '/';

  useEffect(() => {
    void sessionStore.restore();
  }, []);
  useEffect(() => {
    if (session.status === 'signed-in') void navigate(target, { replace: true });
  }, [session.status, navigate, target]);
  return state;
}
