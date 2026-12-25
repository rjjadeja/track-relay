import { useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { ErrorState, PageLoading } from '../components/States';
import { sessionStore } from './session';
import { useSessionState } from './useSession';

export function RequireSession() {
  const session = useSessionState();
  const location = useLocation();

  useEffect(() => {
    void sessionStore.restore();
  }, []);

  switch (session.status) {
    case 'loading':
      return <PageLoading label="Opening your workspace" />;
    case 'failed':
      return (
        <main className="solo">
          <ErrorState
            error={session.error}
            onRetry={() => {
              void sessionStore.restore();
            }}
          />
        </main>
      );
    case 'signed-out':
      return (
        <Navigate
          to="/login"
          replace
          state={{ from: `${location.pathname}${location.search}`, expired: session.expired }}
        />
      );
    case 'signed-in':
      return <Outlet />;
  }
}
