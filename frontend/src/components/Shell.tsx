import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigation } from 'react-router';
import { api } from '../api/client';
import { queries } from '../api/queries';
import type { Summary } from '../api/types';
import { sessionStore } from '../auth/session';
import { useAccount } from '../auth/useSession';
import { formatCount } from '../lib/format';
import type { Action } from '../lib/permissions';
import { ROLE } from '../lib/status';
import { Brand } from './Brand';
import { Icon } from './Icon';

interface NavItem {
  to: string;
  label: string;
  count?: (summary: Summary) => number;
  needs?: Action;
  exact?: boolean;
}

const NAVIGATION: { heading: string; items: NavItem[] }[] = [
  {
    heading: 'Operate',
    items: [
      { to: '/', label: 'Overview', exact: true },
      { to: '/shipments', label: 'Shipments' },
      { to: '/simulator', label: 'Simulator' },
    ],
  },
  {
    heading: 'Needs attention',
    items: [
      { to: '/insights/stuck', label: 'Stuck shipments', count: (s) => s.openStuck },
      {
        to: '/insights/failed-deliveries',
        label: 'Failed deliveries',
        count: (s) => s.openFailedDeliveries,
      },
      { to: '/status-mappings', label: 'Status mapping', count: (s) => s.mappingsToReview },
    ],
  },
  {
    heading: 'Carriers',
    items: [
      { to: '/carriers', label: 'Carriers' },
      { to: '/insights/carriers', label: 'Performance' },
    ],
  },
  {
    heading: 'Integrate',
    items: [
      { to: '/webhooks', label: 'Webhook endpoints', exact: true },
      {
        to: '/webhooks/deliveries',
        label: 'Delivery log',
        count: (s) => s.failedWebhookDeliveriesLast24h,
      },
      { to: '/settings/api-keys', label: 'API keys', needs: 'apiKeys.manage' },
    ],
  },
  { heading: 'Workspace', items: [{ to: '/settings/team', label: 'Team and password' }] },
];

async function signOut(): Promise<void> {
  const refreshToken = sessionStore.storedToken();
  sessionStore.clear(false);
  if (refreshToken) {
    // Signing out must work offline too. An unreachable server lets the token expire by itself.
    await api.POST('/auth/logout', { body: { refreshToken } }).catch(() => undefined);
  }
}

function Navigation({ open, onNavigate }: { open: boolean; onNavigate: () => void }) {
  const { user, tenant, can } = useAccount();
  const summary = useQuery(queries.summary(false));
  return (
    <div className={open ? 'sidebar open' : 'sidebar'} id="navigation">
      <nav aria-label="Main">
        {NAVIGATION.map((group) => (
          <section key={group.heading}>
            <h2>{group.heading}</h2>
            <ul>
              {group.items
                .filter((item) => item.needs === undefined || can(item.needs))
                .map((item) => {
                  const count = summary.data && item.count ? item.count(summary.data) : 0;
                  return (
                    <li key={item.to}>
                      <NavLink to={item.to} end={item.exact ?? false} onClick={onNavigate}>
                        {item.label}
                        {count > 0 && <span className="count">{formatCount(count)}</span>}
                      </NavLink>
                    </li>
                  );
                })}
            </ul>
          </section>
        ))}
      </nav>
      <div className="account">
        <strong>{tenant.name}</strong>
        <span>
          {user.name}, {ROLE[user.role].label.toLowerCase()}
        </span>
        <button type="button" className="link" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </div>
  );
}

export function Shell() {
  const { tenant } = useAccount();
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const navigation = useNavigation();
  const main = useRef<HTMLElement>(null);
  const previousPath = useRef(pathname);

  useEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <div className="topbar">
        <Brand />
        <button
          type="button"
          className="icon-button menu-button"
          aria-expanded={open}
          aria-controls="navigation"
          aria-label="Menu"
          onClick={() => {
            setOpen(!open);
          }}
        >
          <Icon name={open ? 'close' : 'menu'} />
        </button>
      </div>
      <Navigation
        open={open}
        onNavigate={() => {
          setOpen(false);
        }}
      />
      <main id="main" ref={main} tabIndex={-1} aria-busy={navigation.state === 'loading'}>
        {tenant.isDemo && (
          <p className="demo-banner">
            <strong>Demo data.</strong> Everything here is simulated, shared with other visitors and
            reset every six hours.
          </p>
        )}
        <Outlet />
      </main>
    </div>
  );
}
