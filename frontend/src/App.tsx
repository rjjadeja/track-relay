import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { createQueryClient } from './api/queries';
import { sessionStore } from './auth/session';
import { ServerGate } from './components/ServerGate';
import { Toasts } from './components/Toasts';
import { routes } from './routes';

export function App() {
  const [client] = useState(createQueryClient);
  const [router] = useState(() => createBrowserRouter(routes));

  useEffect(
    () =>
      sessionStore.subscribe(() => {
        // Nothing of one account may be visible to the next one in the same tab.
        if (sessionStore.get().status === 'signed-out') client.clear();
      }),
    [client],
  );

  return (
    <QueryClientProvider client={client}>
      <ServerGate>
        <RouterProvider router={router} />
      </ServerGate>
      <Toasts />
    </QueryClientProvider>
  );
}
