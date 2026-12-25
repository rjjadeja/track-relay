import type { ComponentType } from 'react';
import type { RouteObject } from 'react-router';
import { RequireSession } from './auth/RequireSession';
import { Shell } from './components/Shell';
import { PageLoading } from './components/States';
import { NotFoundPage, RouteErrorPage } from './pages/NotFoundPage';

const page = (load: () => Promise<ComponentType>) => async () => ({ Component: await load() });

export const routes: RouteObject[] = [
  {
    errorElement: <RouteErrorPage />,
    HydrateFallback: PageLoading,
    children: [
      { path: '/login', lazy: page(async () => (await import('./pages/LoginPage')).LoginPage) },
      { path: '/signup', lazy: page(async () => (await import('./pages/SignupPage')).SignupPage) },
      {
        path: '/t/:publicId',
        lazy: page(async () => (await import('./pages/PublicTrackingPage')).PublicTrackingPage),
      },
      {
        element: <RequireSession />,
        children: [
          {
            element: <Shell />,
            children: [
              {
                index: true,
                lazy: page(async () => (await import('./pages/OverviewPage')).OverviewPage),
              },
              {
                path: '/shipments',
                lazy: page(async () => (await import('./pages/ShipmentsPage')).ShipmentsPage),
              },
              {
                path: '/shipments/:id',
                lazy: page(async () => (await import('./pages/ShipmentPage')).ShipmentPage),
              },
              {
                path: '/simulator',
                lazy: page(async () => (await import('./pages/SimulatorPage')).SimulatorPage),
              },
              {
                path: '/insights/stuck',
                lazy: page(async () => (await import('./pages/StuckPage')).StuckPage),
              },
              {
                path: '/insights/failed-deliveries',
                lazy: page(
                  async () => (await import('./pages/FailedDeliveriesPage')).FailedDeliveriesPage,
                ),
              },
              {
                path: '/insights/carriers',
                lazy: page(async () => (await import('./pages/PerformancePage')).PerformancePage),
              },
              {
                path: '/status-mappings',
                lazy: page(async () => (await import('./pages/MappingsPage')).MappingsPage),
              },
              {
                path: '/carriers',
                lazy: page(async () => (await import('./pages/CarriersPage')).CarriersPage),
              },
              {
                path: '/webhooks',
                lazy: page(async () => (await import('./pages/WebhooksPage')).WebhooksPage),
              },
              {
                path: '/webhooks/deliveries',
                lazy: page(async () => (await import('./pages/DeliveriesPage')).DeliveriesPage),
              },
              {
                path: '/webhooks/deliveries/:id',
                lazy: page(async () => (await import('./pages/DeliveryPage')).DeliveryPage),
              },
              {
                path: '/settings/api-keys',
                lazy: page(async () => (await import('./pages/ApiKeysPage')).ApiKeysPage),
              },
              {
                path: '/settings/team',
                lazy: page(async () => (await import('./pages/TeamPage')).TeamPage),
              },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
];
