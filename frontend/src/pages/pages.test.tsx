import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { describe, expect, it } from 'vitest';
import { sessionStore } from '../auth/session';
import { problem } from '../mocks/handlers';
import { renderApp } from '../test/renderApp';
import { server } from '../test/server';

const API = '*/api/v1';

describe('sign in', () => {
  it('checks the form before it sends anything', async () => {
    const { user } = renderApp('/login', { signedIn: false });
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Enter a valid email address.')).toBeVisible();
    expect(screen.getByLabelText('Email')).toHaveFocus();
  });

  it('AC-01.2 shows the answer of the server to a wrong password', async () => {
    const { user } = renderApp('/login', { signedIn: false });
    await user.type(await screen.findByLabelText('Email'), 'owner@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong-password{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The email or the password is wrong.',
    );
  });

  it('AC-04.1 opens the demo with one click and labels its data', async () => {
    const { user } = renderApp('/login', { signedIn: false, demo: true });
    await user.click(await screen.findByRole('button', { name: 'Open the demo workspace' }));
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeVisible();
    expect(screen.getByText('Demo data.')).toBeVisible();
  });

  it('returns to the page that asked for a sign in', async () => {
    const { user, router } = renderApp('/insights/stuck', { signedIn: false });
    await user.type(await screen.findByLabelText('Email'), 'owner@example.com');
    await user.type(screen.getByLabelText('Password'), 'long-enough-password{Enter}');
    expect(await screen.findByRole('heading', { name: 'Stuck shipments' })).toBeVisible();
    expect(router.state.location.pathname).toBe('/insights/stuck');
  });
});

describe('AC-27.4 cold start', () => {
  it('explains the wait and continues by itself', async () => {
    let awake = false;
    renderApp('/login', { signedIn: false });
    const asleep = () => new HttpResponse('<html></html>', { status: 503 });
    server.use(
      http.get(`${API}/public/config`, () => (awake ? undefined : asleep())),
      http.get('*/health', () => (awake ? undefined : asleep())),
    );
    expect(
      await screen.findByText('Waking the server, this can take about a minute'),
    ).toBeVisible();
    awake = true;
    expect(
      await screen.findByRole('button', { name: 'Open the demo workspace' }, { timeout: 5_000 }),
    ).toBeVisible();
  });
});

describe('shipment list', () => {
  it('AC-09.2 has an empty state', async () => {
    renderApp('/shipments', { empty: true });
    expect(await screen.findByText('No shipments yet')).toBeVisible();
  });

  it('AC-26.1 shows detail and request id of an error, and can try again', async () => {
    const { user } = renderApp('/shipments');
    server.use(
      http.get(
        `${API}/shipments`,
        () => problem(400, 'invalid-cursor', 'This cursor cannot be used.'),
        { once: true },
      ),
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This cursor cannot be used.');
    expect(alert).toHaveTextContent(/Request [0-9a-f-]{36}/);
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('table')).toBeVisible();
  });

  it('AC-09.1 filters by status and keeps the filter in the address', async () => {
    const { user, router } = renderApp('/shipments');
    await screen.findByRole('table');
    await user.selectOptions(screen.getByLabelText('Status'), 'RTO_DELIVERED');
    await waitFor(() => {
      const rows = screen.getAllByRole('row').slice(1);
      expect(rows.length).toBeGreaterThan(0);
      rows.forEach((row) => {
        expect(row).toHaveTextContent('Returned to sender');
      });
    });
    expect(router.state.location.search).toBe('?status=RTO_DELIVERED');
  });

  it('AC-26.2 moves between pages', async () => {
    const { user } = renderApp('/shipments');
    const first = (await screen.findAllByRole('rowheader'))[0]?.textContent;
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Page 2')).toBeVisible();
    await waitFor(() => {
      expect(screen.getAllByRole('rowheader')[0]?.textContent).not.toBe(first);
    });
    await user.click(screen.getByRole('button', { name: 'Previous' }));
    await waitFor(() => {
      expect(screen.getAllByRole('rowheader')[0]?.textContent).toBe(first);
    });
  });

  it('hides actions that the role does not allow', async () => {
    renderApp('/shipments', { role: 'VIEWER' });
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: 'Register shipments' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'API keys' })).toBeNull();
  });
});

describe('registering shipments', () => {
  it('AC-08.1 recognises the carrier and opens the new shipment', async () => {
    const { user, router } = renderApp('/shipments?register=1');
    await user.type(await screen.findByLabelText('Tracking number'), 'simn 9999999999');
    expect(await screen.findByText('Recognised as', { exact: false })).toHaveTextContent(
      'Recognised as Simulator.',
    );
    await user.click(screen.getByRole('button', { name: 'Register' }));
    expect(await screen.findByRole('heading', { name: 'SIMN9999999999' })).toBeVisible();
    expect(router.state.location.pathname).toMatch(/^\/shipments\/.+/);
    expect(screen.getAllByText('Awaiting first update')[0]).toBeVisible();
  });

  it('AC-08.2 offers the candidates when no carrier is clear', async () => {
    const { user } = renderApp('/shipments?register=1');
    await user.type(await screen.findByLabelText('Tracking number'), '1234567890');
    await user.click(screen.getByRole('button', { name: 'Register' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No carrier fits this number');
    expect(screen.getByRole('button', { name: 'Delhivery' })).toBeDisabled();
  });

  it('AC-07.2 reports each number of a batch', async () => {
    const { user } = renderApp('/shipments?register=1');
    await user.click(await screen.findByRole('button', { name: 'Up to 100' }));
    await user.type(
      screen.getByLabelText('Tracking numbers'),
      'SIMN7777777777{Enter}SIMN7777777777{Enter}1234567890',
    );
    await user.click(screen.getByRole('button', { name: 'Register 3' }));
    expect(await screen.findByText(/already known/)).toHaveTextContent(
      '1 registered, 1 already known, 1 failed.',
    );
  });
});

describe('shipment detail', () => {
  const returned = (db: ReturnType<typeof renderApp>['db']) =>
    db.journeys.find((journey) => journey.scenario === 'TWO_FAILED_ATTEMPTS_THEN_RTO');

  it('AC-10.1 lists events newest first with canonical and raw status', async () => {
    const { db, router } = renderApp('/');
    await router.navigate(`/shipments/${returned(db)?.id ?? ''}`);
    const timeline = await screen.findByRole('list', { name: 'Events, newest first' });
    const items = within(timeline).getAllByRole('listitem');
    expect(items).toHaveLength(12);
    expect(items[0]).toHaveTextContent('Returned to sender');
    expect(items[0]).toHaveTextContent('Return delivered to sender');
    expect(items.at(-1)).toHaveTextContent('Shipment information received');
  });

  it('AC-10.2 opens the carrier data of an event', async () => {
    const { db, router, user } = renderApp('/');
    await router.navigate(`/shipments/${returned(db)?.id ?? ''}`);
    await user.click(
      await screen.findByRole('button', { name: 'Show the carrier data of Undelivered' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Carrier data' });
    expect(await within(dialog).findByText(/"status": "Undelivered"/)).toBeVisible();
  });

  it('AC-11.1 counts down after a refresh that came too early', async () => {
    const { db, router, user } = renderApp('/');
    const moving = db.journeys.at(-1);
    db.lastRefresh.set(moving?.id ?? '', Date.now());
    await router.navigate(`/shipments/${moving?.id ?? ''}`);
    await user.click(await screen.findByRole('button', { name: 'Refresh' }));
    expect(await screen.findByRole('button', { name: /Refresh in 1[45] s/ })).toBeDisabled();
  });

  it('AC-11.2 deletes after a confirmation', async () => {
    const { db, router, user } = renderApp('/');
    const target = returned(db);
    await router.navigate(`/shipments/${target?.id ?? ''}`);
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Delete shipment' }));
    expect(await screen.findByRole('heading', { name: 'Shipments' })).toBeVisible();
    expect(db.journeys).not.toContain(target);
  });

  it('AC-10.3 explains a missing shipment', async () => {
    renderApp('/shipments/unknown');
    expect(await screen.findByText('This shipment does not exist')).toBeVisible();
  });
});

describe('secrets', () => {
  it('AC-03.1 keeps a new API key open until it is confirmed as saved', async () => {
    const { user } = renderApp('/settings/api-keys');
    await user.click(await screen.findByRole('button', { name: 'Create API key' }));
    await user.type(screen.getByLabelText('Name'), 'Warehouse');
    await user.click(screen.getByRole('button', { name: 'Create key' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save your API key' });
    expect(within(dialog).getByText(/^tr_0a1b2c3d_/)).toBeVisible();
    expect(within(dialog).queryByRole('button', { name: 'Close' })).toBeNull();
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(dialog).toBeVisible();
    const done = within(dialog).getByRole('button', { name: 'Done' });
    expect(done).toBeDisabled();
    await user.click(within(dialog).getByRole('checkbox'));
    await user.click(done);
    expect(screen.queryByText(/^tr_0a1b2c3d_/)).toBeNull();
    expect(await screen.findByText('Warehouse')).toBeVisible();
  });

  it('AC-17.1 shows the signing secret after an endpoint was added', async () => {
    const { user } = renderApp('/webhooks', { empty: true });
    await user.click(await screen.findByRole('button', { name: 'Add endpoint' }));
    await user.type(screen.getByLabelText('URL'), 'http://example.com');
    const dialog = screen.getByRole('dialog', { name: 'Add endpoint' });
    await user.click(within(dialog).getByRole('button', { name: 'Add endpoint' }));
    expect(within(dialog).getByText('The URL must start with https://.')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Use the test receiver' }));
    await user.click(within(dialog).getByRole('button', { name: 'Add endpoint' }));
    expect(
      await screen.findByRole('dialog', { name: 'Save the signing secret' }),
    ).toHaveTextContent('whsec_');
  });
});

describe('other screens', () => {
  it('AC-16.1 corrects a phrase and says how many events change', async () => {
    const { user } = renderApp('/status-mappings');
    const phrase = 'Load shifted to alternate linehaul';
    const select = await screen.findByLabelText(`Status for ${phrase}`);
    expect(select).toHaveValue('IN_TRANSIT');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/^Saved. Updating \d+ past events/)).toBeVisible();
    expect(await screen.findByText('Every phrase is recognised')).toBeVisible();
  });

  it('AC-19.2 sends a finished delivery again', async () => {
    const { db, router, user } = renderApp('/');
    const original = db.deliveries.find((delivery) => delivery.status === 'FAILED');
    await router.navigate(`/webhooks/deliveries/${original?.id ?? ''}`);
    await user.click(await screen.findByRole('button', { name: 'Send again' }));
    expect(await screen.findByText('Earlier delivery')).toBeVisible();
    expect(screen.getByText(original?.eventId ?? '')).toBeVisible();
  });

  it('AC-05.2 marks carriers without documentation as stubs', async () => {
    renderApp('/carriers');
    expect(await screen.findAllByText('Stub, not available')).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Add credentials' })).toHaveLength(2);
  });

  it('AC-03.3 explains to other roles why the API keys are closed', async () => {
    renderApp('/settings/api-keys', { role: 'OPERATOR' });
    expect(await screen.findByText('Only owners can open this')).toBeVisible();
  });

  it('AC-25.1 shows the public page without a session', async () => {
    const { db, router } = renderApp('/login', { signedIn: false });
    const journey = db.journeys[0];
    await router.navigate(`/t/${journey?.publicId ?? ''}`);
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(
      'Your parcel was delivered',
    );
    expect(screen.queryByText(journey?.trackingNumber ?? '')).toBeNull();
    expect(sessionStore.get().status).toBe('signed-out');
  });

  it('AC-25.2 has one answer for unknown and deleted parcels', async () => {
    renderApp('/t/unknown', { signedIn: false });
    expect(await screen.findByText('We cannot find this parcel')).toBeVisible();
  });
});
