import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { createQueryClient } from '../api/queries';
import { sessionStore } from '../auth/session';
import { ServerGate } from '../components/ServerGate';
import { Toasts } from '../components/Toasts';
import { MockDb, type MockOptions } from '../mocks/db';
import { createHandlers } from '../mocks/handlers';
import { routes } from '../routes';
import { server } from './server';

/** Renders the whole dashboard at an address, against a fresh mock of the API. */
export function renderApp(
  path: string,
  { signedIn = true, ...options }: MockOptions & { signedIn?: boolean } = {},
) {
  const db = new MockDb({ demo: false, ...options });
  server.use(...createHandlers(db));
  const user = db.users[0];
  if (signedIn && user) {
    sessionStore.start({
      accessToken: 'test-access',
      expiresIn: 900,
      refreshToken: 'mock-refresh-test',
      refreshExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      user,
      tenant: db.tenant,
    });
  }
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ServerGate>
        <RouterProvider router={router} />
      </ServerGate>
      <Toasts />
    </QueryClientProvider>,
  );
  return { db, router, user: userEvent.setup() };
}
