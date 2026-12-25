import type { ReactNode } from 'react';
import { toApiError, type ApiError } from '../api/errors';
import { Button } from './Button';
import { Icon } from './Icon';

export function PageLoading({ label = 'Loading' }: { label?: string }) {
  return (
    <main className="solo" aria-busy="true">
      <p className="page-loading" role="status">
        <span className="runner" aria-hidden="true" />
        {label}
      </p>
    </main>
  );
}

export function RowsLoading({ rows = 8 }: { rows?: number }) {
  return (
    <div className="rows-loading" role="status">
      <span className="visually-hidden">Loading</span>
      {Array.from({ length: rows }, (_, index) => (
        <span key={index} aria-hidden="true" />
      ))}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="state">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const problem = toApiError(error);
  return (
    <div className="state error" role="alert">
      <Icon name="warning" />
      <h2>{problem.title}</h2>
      {problem.detail !== problem.title && <p>{problem.detail}</p>}
      {problem.requestId && (
        <p className="request-id">
          Request <code>{problem.requestId}</code>
        </p>
      )}
      {onRetry && (
        <Button icon="refresh" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function FormError({ error }: { error: ApiError | null }) {
  if (!error) return null;
  return (
    <div className="form-error" role="alert">
      <Icon name="warning" />
      <div>
        <p>{error.detail}</p>
        {error.retryAfterSeconds !== undefined && (
          <p>Try again in {error.retryAfterSeconds} seconds.</p>
        )}
        {error.requestId && (
          <p className="request-id">
            Request <code>{error.requestId}</code>
          </p>
        )}
      </div>
    </div>
  );
}

export function Forbidden({ what }: { what: string }) {
  return (
    <EmptyState title="Only owners can open this">
      <p>{what} Ask an owner of this workspace for access or have them change your role.</p>
    </EmptyState>
  );
}

interface QueryLike<T> {
  data: T | undefined;
  error: unknown;
  refetch: () => unknown;
}

/** Shows the loading and error state of a query, and a notice when a later refresh failed. */
export function QueryView<T>({
  query,
  loading,
  children,
}: {
  query: QueryLike<T>;
  loading?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  const retry = () => void query.refetch();
  if (query.data === undefined) {
    if (query.error) return <ErrorState error={query.error} onRetry={retry} />;
    return loading ?? <RowsLoading />;
  }
  return (
    <>
      {Boolean(query.error) && (
        <p className="stale-notice" role="status">
          Could not refresh: {toApiError(query.error).detail}{' '}
          <button type="button" className="link" onClick={retry}>
            Try again
          </button>
        </p>
      )}
      {children(query.data)}
    </>
  );
}
