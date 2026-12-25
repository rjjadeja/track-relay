import { LinkButton, Button } from '../components/Button';
import { useTitle } from '../components/PageHeader';
import { EmptyState } from '../components/States';

export function NotFoundPage() {
  useTitle('Page not found');
  return (
    <EmptyState title="There is no page at this address">
      <p>The link may be old or mistyped.</p>
      <LinkButton to="/">Go to the overview</LinkButton>
    </EmptyState>
  );
}

/** Also shown when a page chunk is gone after a new version was published. */
export function RouteErrorPage() {
  return (
    <main className="solo">
      <EmptyState title="This page could not be shown">
        <p>Reloading usually helps, for example after an update of the dashboard.</p>
        <Button
          look="primary"
          onClick={() => {
            window.location.reload();
          }}
        >
          Reload
        </Button>
      </EmptyState>
    </main>
  );
}
