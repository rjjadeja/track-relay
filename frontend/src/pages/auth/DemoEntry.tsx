import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, unwrap } from '../../api/client';
import { toApiError, type ApiError } from '../../api/errors';
import { queries } from '../../api/queries';
import { sessionStore } from '../../auth/session';
import { Button } from '../../components/Button';
import { FormError } from '../../components/States';

/** Loads the public configuration, which is also the request that wakes a sleeping server. */
export function DemoEntry() {
  const config = useQuery(queries.publicConfig());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  if (!config.data?.demoEnabled) return null;

  const open = async () => {
    setBusy(true);
    setError(null);
    try {
      sessionStore.start(await unwrap(api.POST('/auth/demo')));
    } catch (reason) {
      setError(toApiError(reason));
      setBusy(false);
    }
  };
  return (
    <section className="demo-entry">
      <Button look="primary" busy={busy} onClick={() => void open()}>
        Open the demo workspace
      </Button>
      <p>No account needed. Simulated shipments are already on the way.</p>
      <FormError error={error} />
    </section>
  );
}
