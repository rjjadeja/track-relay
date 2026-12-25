import { http, HttpResponse } from 'msw/http';
import { beforeEach, describe, expect, it } from 'vitest';
import { sessionStore } from '../auth/session';
import { MockDb } from '../mocks/db';
import { problem } from '../mocks/handlers';
import { server } from '../test/server';
import { api, unwrap } from './client';
import { ApiError } from './errors';
import type { Session } from './types';

const BASE = 'http://api.test/api/v1';
const db = new MockDb({ empty: true });

function sessionWith(accessToken: string, refreshToken: string): Session {
  const user = db.users[0];
  if (!user) throw new Error('no user');
  return {
    accessToken,
    refreshToken,
    expiresIn: 900,
    refreshExpiresAt: '2030-01-01T00:00:00.000Z',
    user,
    tenant: db.tenant,
  };
}

/** Accepts only the access token "new" and counts what arrives. */
function expiringApi() {
  const seen = { refreshes: [] as string[], summaries: [] as (string | null)[] };
  server.use(
    http.get(`${BASE}/insights/summary`, ({ request }) => {
      const token = request.headers.get('Authorization');
      seen.summaries.push(token);
      return token === 'Bearer new'
        ? HttpResponse.json(db.summary())
        : problem(401, 'token-expired', 'The access token has expired.');
    }),
    http.post(`${BASE}/auth/refresh`, async ({ request }) => {
      const { refreshToken } = (await request.json()) as { refreshToken: string };
      seen.refreshes.push(refreshToken);
      return HttpResponse.json(sessionWith('new', 'refresh-2'));
    }),
  );
  return seen;
}

describe('session renewal', () => {
  beforeEach(() => {
    sessionStore.start(sessionWith('old', 'refresh-1'));
  });

  it('shares one refresh between waiting requests and repeats each of them once', async () => {
    const seen = expiringApi();
    await Promise.all([1, 2, 3].map(() => unwrap(api.GET('/insights/summary'))));
    expect(seen.refreshes).toEqual(['refresh-1']);
    expect(seen.summaries.filter((token) => token === 'Bearer old')).toHaveLength(3);
    expect(seen.summaries.filter((token) => token === 'Bearer new')).toHaveLength(3);
    expect(sessionStore.storedToken()).toBe('refresh-2');
  });

  it('does not repeat a request a second time', async () => {
    let calls = 0;
    server.use(
      http.get(`${BASE}/insights/summary`, () => {
        calls += 1;
        return problem(401, 'token-expired', 'The access token has expired.');
      }),
      http.post(`${BASE}/auth/refresh`, () => HttpResponse.json(sessionWith('new', 'refresh-2'))),
    );
    await expect(unwrap(api.GET('/insights/summary'))).rejects.toMatchObject({
      code: 'token-expired',
    });
    expect(calls).toBe(2);
  });

  it('repeats the body of a write after the renewal', async () => {
    expiringApi();
    const bodies: unknown[] = [];
    server.use(
      http.post(`${BASE}/shipments`, async ({ request }) => {
        bodies.push(await request.json());
        return request.headers.get('Authorization') === 'Bearer new'
          ? HttpResponse.json({}, { status: 201 })
          : problem(401, 'token-expired', 'The access token has expired.');
      }),
    );
    await unwrap(api.POST('/shipments', { body: { trackingNumber: 'SIMN0000000042' } }));
    expect(bodies).toEqual([
      { trackingNumber: 'SIMN0000000042' },
      { trackingNumber: 'SIMN0000000042' },
    ]);
  });

  it('signs out when the refresh token is no longer valid', async () => {
    expiringApi();
    server.use(
      http.post(`${BASE}/auth/refresh`, () => problem(401, 'unauthenticated', 'Revoked.')),
    );
    await expect(unwrap(api.GET('/insights/summary'))).rejects.toBeInstanceOf(ApiError);
    expect(sessionStore.get()).toEqual({ status: 'signed-out', expired: true });
    expect(sessionStore.storedToken()).toBeNull();
  });

  it('uses the token that another tab stored in the meantime', async () => {
    const seen = expiringApi();
    server.use(
      http.post(`${BASE}/auth/refresh`, async ({ request }) => {
        const { refreshToken } = (await request.json()) as { refreshToken: string };
        seen.refreshes.push(refreshToken);
        if (refreshToken === 'refresh-1') {
          localStorage.setItem('track-relay.refresh-token', 'from-other-tab');
          return problem(401, 'unauthenticated', 'Already used.');
        }
        return HttpResponse.json(sessionWith('new', 'refresh-3'));
      }),
    );
    await unwrap(api.GET('/insights/summary'));
    expect(seen.refreshes).toEqual(['refresh-1', 'from-other-tab']);
    expect(sessionStore.get().status).toBe('signed-in');
  });

  it('signs out at once when the account was removed', async () => {
    server.use(
      http.get(`${BASE}/insights/summary`, () => problem(401, 'unauthenticated', 'Unknown user.')),
    );
    await expect(unwrap(api.GET('/insights/summary'))).rejects.toMatchObject({ status: 401 });
    expect(sessionStore.get().status).toBe('signed-out');
  });
});

describe('errors and queries', () => {
  beforeEach(() => {
    sessionStore.start(sessionWith('new', 'refresh-1'));
  });

  it('keeps code, detail, request id, field errors and waiting time of a problem', async () => {
    server.use(
      http.get(`${BASE}/shipments`, () =>
        problem(429, 'rate-limited', 'Too many requests.', {
          retryAfter: 17,
          errors: [{ path: 'q', code: 'too_small', message: 'Too short.' }],
        }),
      ),
    );
    const error = await unwrap(api.GET('/shipments')).catch((reason: unknown) => reason);
    expect(error).toMatchObject({
      status: 429,
      code: 'rate-limited',
      detail: 'Too many requests.',
      retryAfterSeconds: 17,
      errors: [{ path: 'q' }],
    });
    expect((error as ApiError).requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sends several statuses as one comma separated value', async () => {
    let address = '';
    server.use(
      http.get(`${BASE}/shipments`, ({ request }) => {
        address = request.url;
        return HttpResponse.json({
          data: [],
          page: { limit: 20, hasMore: false, nextCursor: null },
        });
      }),
    );
    await unwrap(
      api.GET('/shipments', { params: { query: { status: ['DELIVERED', 'EXCEPTION'] } } }),
    );
    expect(new URL(address).searchParams.getAll('status')).toEqual(['DELIVERED,EXCEPTION']);
  });
});
