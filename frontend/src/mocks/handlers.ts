import type { JsonBodyType } from 'msw';
import { http, HttpResponse } from 'msw/http';
import type {
  FieldError,
  Page,
  ProblemCode,
  Scenario,
  Session,
  WebhookDelivery,
  WebhookDeliveryDetail,
} from '../api/types';
import { roleCan, type Action } from '../lib/permissions';
import { mockId, type MockDb } from './db';
import { SCENARIOS } from './scripts';

const base = '*/api/v1';
const REFRESH_COOLDOWN_MS = 15_000;

export function problem(
  status: number,
  code: ProblemCode,
  detail: string,
  extra: { errors?: FieldError[]; candidates?: unknown[]; retryAfter?: number } = {},
) {
  const { retryAfter, ...body } = extra;
  const title = code.replaceAll('-', ' ');
  return HttpResponse.json(
    {
      type: `/problems/${code}`,
      title: title.charAt(0).toUpperCase() + title.slice(1),
      status,
      detail,
      code,
      requestId: mockId(),
      ...body,
    },
    {
      status,
      headers: {
        'Content-Type': 'application/problem+json',
        ...(retryAfter === undefined ? {} : { 'Retry-After': String(retryAfter) }),
      },
    },
  );
}

const notFound = () => problem(404, 'not-found', 'This resource does not exist.');
const noContent = () => new HttpResponse(null, { status: 204 });

function paged<T>(url: string, rows: T[]) {
  const params = new URL(url).searchParams;
  const limit = Number(params.get('limit') ?? 20);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return problem(400, 'validation-failed', 'limit must be between 1 and 100.');
  }
  const start = Number(params.get('cursor')?.replace('mock-', '') ?? 0);
  const hasMore = rows.length > start + limit;
  const page: Page = { limit, hasMore, nextCursor: hasMore ? `mock-${start + limit}` : null };
  return HttpResponse.json({ data: rows.slice(start, start + limit), page } as JsonBodyType);
}

export function createHandlers(db: MockDb) {
  let sessions = 0;
  const session = (): Session => {
    const user = db.users[0];
    if (!user) throw new Error('The mock workspace has no user');
    sessions += 1;
    return {
      accessToken: `mock-access-${sessions}`,
      expiresIn: 900,
      refreshToken: `mock-refresh-${sessions}`,
      refreshExpiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      user,
      tenant: db.tenant,
    };
  };
  const denied = (action: Action) => {
    const role = db.users[0]?.role ?? 'VIEWER';
    return roleCan(role, action)
      ? null
      : problem(403, 'forbidden', 'Your role does not allow this.');
  };
  const demoBlocked = () =>
    db.tenant.isDemo
      ? problem(403, 'demo-restricted', 'This is switched off in the shared demo.')
      : null;
  const journey = (id: unknown) => db.journeys.find((item) => item.id === id);
  const carrierName = (code: string) => db.carriers().find((item) => item.code === code)?.name;
  const secret = () => `whsec_${btoa(mockId()).slice(0, 40).padEnd(43, 'B')}=`;

  const insights = (url: string, type: 'STUCK' | 'FAILED_DELIVERY') => {
    const params = new URL(url).searchParams;
    const state = params.get('state') ?? 'OPEN';
    const carrier = params.get('carrier');
    const category = params.get('category');
    const rows = db.journeys
      .filter((item) => carrier === null || item.carrier.code === carrier)
      .flatMap((item) =>
        db.insightsOf(item).map((insight) => ({ insight, shipment: db.shipment(item) })),
      )
      .filter(
        ({ insight }) =>
          insight.type === type &&
          insight.state === state &&
          (category === null || insight.category === category),
      )
      .sort((a, b) => Date.parse(b.insight.detectedAt) - Date.parse(a.insight.detectedAt));
    return paged(url, rows);
  };

  function registerOne(input: {
    trackingNumber: string;
    carrier?: string;
    reference?: string;
    title?: string;
  }) {
    const existing = db.journeys.find((item) => item.trackingNumber === input.trackingNumber);
    if (existing) return { outcome: 'EXISTING' as const, shipment: db.shipment(existing) };
    const code =
      input.carrier ?? (input.trackingNumber.startsWith('SIM') ? 'simulator' : undefined);
    if (code === undefined) {
      return {
        outcome: 'ERROR' as const,
        error: problem(
          422,
          'carrier-undetermined',
          'No carrier fits this number clearly. Choose one.',
          {
            candidates: [
              {
                carrier: { code: 'delhivery', name: 'Delhivery' },
                confidence: 0.4,
                configured: false,
              },
            ],
          },
        ),
      };
    }
    const created = db.register({
      scenario: code === 'simulator' ? 'NORMAL_DELIVERY' : null,
      carrier: { code, name: carrierName(code) ?? code },
      trackingNumber: input.trackingNumber,
      reference: input.reference ?? null,
      title: input.title ?? null,
      startedAt: Date.now(),
      timeScale: 1,
      steps: [],
    });
    return { outcome: 'CREATED' as const, shipment: db.shipment(created) };
  }

  return [
    http.get('*/health', () =>
      HttpResponse.json({
        status: 'ok',
        version: '1.0.0',
        uptimeSeconds: 60,
        checks: { database: 'up', queue: 'up', scheduler: 'up', ai: 'fallback' },
      }),
    ),
    http.get(`${base}/public/config`, () =>
      HttpResponse.json({ demoEnabled: true, aiMode: 'FALLBACK' }),
    ),
    http.get(`${base}/public/track/:publicId`, ({ params }) => {
      const found = db.journeys.find((item) => item.publicId === params.publicId);
      if (!found) return notFound();
      const shipment = db.shipment(found);
      return HttpResponse.json({
        publicId: found.publicId,
        senderName: db.tenant.name,
        carrierName: found.carrier.name,
        trackingNumberMasked: `••••••${found.trackingNumber.slice(-4)}`,
        title: found.title,
        status: shipment.status,
        lastEventAt: shipment.lastEventAt,
        simulated: shipment.simulated,
        events: db.eventsOf(found).map((event) => ({
          status: event.status,
          description: event.rawStatus,
          location: event.location,
          eventTime: event.eventTime,
        })),
      });
    }),

    http.post(`${base}/auth/demo`, () => HttpResponse.json(session())),
    http.post(`${base}/auth/signup`, () => HttpResponse.json(session(), { status: 201 })),
    http.post(`${base}/auth/login`, async ({ request }) => {
      const { password } = (await request.json()) as { password: string };
      return password === 'wrong-password'
        ? problem(401, 'invalid-credentials', 'The email or the password is wrong.')
        : HttpResponse.json(session());
    }),
    http.post(`${base}/auth/refresh`, async ({ request }) => {
      const { refreshToken } = (await request.json()) as { refreshToken: string };
      return refreshToken.startsWith('mock-refresh-')
        ? HttpResponse.json(session())
        : problem(401, 'unauthenticated', 'The session has ended.');
    }),
    http.post(`${base}/auth/logout`, noContent),
    http.get(`${base}/me`, () => HttpResponse.json({ user: db.users[0], tenant: db.tenant })),
    http.post(`${base}/me/password`, () => demoBlocked() ?? noContent()),

    http.get(
      `${base}/users`,
      ({ request }) => denied('members.manage') ?? paged(request.url, db.users),
    ),
    http.post(`${base}/users`, async ({ request }) => {
      const blocked = denied('members.manage') ?? demoBlocked();
      if (blocked) return blocked;
      const body = (await request.json()) as Pick<
        (typeof db.users)[number],
        'name' | 'email' | 'role'
      >;
      if (db.users.some((user) => user.email === body.email)) {
        return problem(409, 'email-taken', 'This email address already has an account.');
      }
      const user = {
        id: mockId(),
        name: body.name,
        email: body.email,
        role: body.role,
        createdAt: new Date().toISOString(),
      };
      db.users.push(user);
      return HttpResponse.json(user, { status: 201 });
    }),
    http.patch(`${base}/users/:id`, async ({ params, request }) => {
      const user = db.users.find((item) => item.id === params.id);
      if (!user) return notFound();
      Object.assign(user, await request.json());
      return HttpResponse.json(user);
    }),
    http.delete(`${base}/users/:id`, ({ params }) => {
      const index = db.users.findIndex((item) => item.id === params.id);
      if (index < 0) return notFound();
      db.users.splice(index, 1);
      return noContent();
    }),

    http.get(
      `${base}/api-keys`,
      ({ request }) => denied('apiKeys.manage') ?? paged(request.url, db.keys),
    ),
    http.post(`${base}/api-keys`, async ({ request }) => {
      const body = (await request.json()) as { name: string; scope: 'READ'; expiresAt?: string };
      const key = {
        id: mockId(),
        name: body.name,
        prefix: 'tr_0a1b2c3d',
        scope: body.scope,
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
        expiresAt: body.expiresAt ?? null,
        revokedAt: null,
      };
      db.keys.unshift(key);
      return HttpResponse.json(
        { ...key, key: `tr_0a1b2c3d_${'mock'.repeat(10)}key` },
        { status: 201 },
      );
    }),
    http.delete(`${base}/api-keys/:id`, ({ params }) => {
      const key = db.keys.find((item) => item.id === params.id);
      if (!key) return notFound();
      key.revokedAt = new Date().toISOString();
      return noContent();
    }),

    http.get(`${base}/carriers`, ({ request }) => paged(request.url, db.carriers())),
    http.post(`${base}/carriers/detect`, async ({ request }) => {
      const { trackingNumber } = (await request.json()) as { trackingNumber: string };
      const simulated = trackingNumber.startsWith('SIM');
      const simulator = { code: 'simulator', name: 'Simulator' };
      const other = { code: 'delhivery', name: 'Delhivery' };
      return HttpResponse.json({
        trackingNumber,
        candidates: simulated
          ? [{ carrier: simulator, confidence: 1, configured: true }]
          : [{ carrier: other, confidence: 0.4, configured: false }],
        selected: simulated ? simulator : null,
      });
    }),
    http.get(
      `${base}/carrier-accounts`,
      ({ request }) => denied('carrierAccounts.manage') ?? paged(request.url, db.accounts),
    ),
    http.put(`${base}/carrier-accounts/:carrier`, async ({ params, request }) => {
      const blocked = denied('carrierAccounts.manage') ?? demoBlocked();
      if (blocked) return blocked;
      const code = String(params.carrier);
      const name = carrierName(code);
      if (name === undefined) return notFound();
      const body = (await request.json()) as { credentials: object; enabled: boolean };
      const now = new Date().toISOString();
      const account = {
        carrier: { code, name },
        status: body.enabled ? ('ACTIVE' as const) : ('DISABLED' as const),
        configuredFields: Object.keys(body.credentials),
        inboundWebhookUrl: `http://localhost:8082/api/v1/hooks/${code}/${'a4'.repeat(24)}`,
        webhookVerification:
          'webhookToken' in body.credentials ? ('CONFIGURED' as const) : ('MISSING_TOKEN' as const),
        simulatorWebhookSecret: null,
        managed: false,
        createdAt: now,
        updatedAt: now,
      };
      const index = db.accounts.findIndex((item) => item.carrier.code === code);
      if (index >= 0) db.accounts[index] = account;
      else db.accounts.push(account);
      return HttpResponse.json(account, { status: index >= 0 ? 200 : 201 });
    }),
    http.delete(`${base}/carrier-accounts/:carrier`, ({ params }) => {
      const index = db.accounts.findIndex((item) => item.carrier.code === params.carrier);
      if (index < 0) return notFound();
      db.accounts.splice(index, 1);
      return noContent();
    }),
    http.post(`${base}/carrier-accounts/:carrier/rotate-inbound-key`, ({ params }) => {
      const account = db.accounts.find((item) => item.carrier.code === params.carrier);
      if (!account) return notFound();
      account.inboundWebhookUrl = `http://localhost:8082/api/v1/hooks/${String(params.carrier)}/${'c7'.repeat(24)}`;
      return HttpResponse.json(account);
    }),

    http.get(`${base}/shipments`, ({ request }) => {
      const params = new URL(request.url).searchParams;
      const statuses = params.get('status')?.split(',');
      const q = params.get('q');
      const carrier = params.get('carrier');
      const insight = params.get('insight');
      const from = params.get('createdFrom');
      const to = params.get('createdTo');
      const rows = db.shipments().filter((item) => {
        const created = Date.parse(item.createdAt);
        return (
          (!statuses || statuses.includes(item.status)) &&
          (q === null || item.trackingNumber.startsWith(q.toUpperCase()) || item.reference === q) &&
          (carrier === null || item.carrier.code === carrier) &&
          (insight === null || item.openInsights.some((type) => type === insight)) &&
          (from === null || created >= Date.parse(from)) &&
          (to === null || created < Date.parse(to))
        );
      });
      return paged(request.url, rows);
    }),
    http.post(`${base}/shipments`, async ({ request }) => {
      const blocked = denied('shipments.write');
      if (blocked) return blocked;
      const body = (await request.json()) as
        { trackingNumber: string } | { shipments: { trackingNumber: string }[] };
      if (!('shipments' in body)) {
        const result = registerOne(body);
        if (result.outcome === 'ERROR') return result.error;
        return HttpResponse.json(result.shipment, {
          status: result.outcome === 'CREATED' ? 201 : 200,
        });
      }
      const results = await Promise.all(
        body.shipments.map(async (item, index) => {
          const result = registerOne(item);
          if (result.outcome !== 'ERROR') return { index, ...result };
          return { index, outcome: result.outcome, error: (await result.error.json()) as unknown };
        }),
      );
      const count = (outcome: string) => results.filter((item) => item.outcome === outcome).length;
      return HttpResponse.json({
        results,
        summary: { created: count('CREATED'), existing: count('EXISTING'), failed: count('ERROR') },
      } as JsonBodyType);
    }),
    http.get(`${base}/shipments/:id`, ({ params }) => {
      const found = journey(params.id);
      return found ? HttpResponse.json(db.detail(found)) : notFound();
    }),
    http.delete(`${base}/shipments/:id`, ({ params }) => {
      const index = db.journeys.findIndex((item) => item.id === params.id);
      if (index < 0) return notFound();
      db.journeys.splice(index, 1);
      return noContent();
    }),
    http.get(`${base}/shipments/:id/events`, ({ params, request }) => {
      const found = journey(params.id);
      return found ? paged(request.url, db.eventsOf(found)) : notFound();
    }),
    http.get(`${base}/shipments/:id/events/:eventId/raw`, ({ params }) => {
      const found = journey(params.id);
      const event = found && db.eventsOf(found).find((item) => item.id === params.eventId);
      if (!found || !event) return notFound();
      return HttpResponse.json({
        eventId: event.id,
        source: event.source,
        receivedAt: event.receivedAt,
        payload: {
          trackingNumber: found.trackingNumber,
          events: [
            {
              status: event.rawStatus,
              occurredAt: event.eventTime,
              location: event.location,
              note: event.remark,
            },
          ],
        },
      });
    }),
    http.post(`${base}/shipments/:id/refresh`, ({ params }) => {
      const found = journey(params.id);
      if (!found) return notFound();
      const wait = (db.lastRefresh.get(found.id) ?? 0) + REFRESH_COOLDOWN_MS - Date.now();
      if (wait > 0) {
        return problem(429, 'refresh-cooldown', 'This shipment was refreshed a moment ago.', {
          retryAfter: Math.ceil(wait / 1000),
        });
      }
      db.lastRefresh.set(found.id, Date.now());
      return HttpResponse.json(db.shipment(found), { status: 202 });
    }),

    http.get(`${base}/status-mappings`, ({ request }) => {
      const params = new URL(request.url).searchParams;
      const matches = (name: string, value: string) => {
        const wanted = params.get(name);
        return wanted === null || wanted === value;
      };
      const rows = db
        .mappingList()
        .filter(
          (item) =>
            item.occurrences > 0 &&
            matches('reviewed', String(item.reviewed)) &&
            matches('status', item.status) &&
            matches('source', item.source) &&
            matches('carrier', item.carrier.code),
        );
      return paged(request.url, rows);
    }),
    http.put(`${base}/status-mappings/:id`, async ({ params, request }) => {
      const blocked = denied('mappings.write');
      if (blocked) return blocked;
      const mapping = db.mappings.find((item) => item.id === params.id);
      if (!mapping) return notFound();
      const { status } = (await request.json()) as Pick<typeof mapping, 'status'>;
      const changed = mapping.status !== status;
      Object.assign(mapping, {
        status,
        source: 'HUMAN',
        confidence: 1,
        reviewed: true,
        suggestedStatus: null,
        aiState: 'NOT_NEEDED',
        reviewedBy: db.users[0]?.name ?? null,
        reviewedAt: new Date().toISOString(),
      });
      const current = db.mappingList().find((item) => item.id === mapping.id) ?? mapping;
      return HttpResponse.json({
        mapping: current,
        affectedEvents: changed ? current.occurrences : 0,
        reapply: changed ? 'QUEUED' : 'NOT_NEEDED',
      });
    }),

    http.get(`${base}/webhook-endpoints`, ({ request }) => paged(request.url, db.endpoints)),
    http.post(`${base}/webhook-endpoints`, async ({ request }) => {
      const blocked = denied('webhooks.write');
      if (blocked) return blocked;
      const body = (await request.json()) as Pick<
        (typeof db.endpoints)[number],
        'url' | 'description' | 'events'
      >;
      if (db.tenant.isDemo && body.url !== db.receiverUrl) {
        return problem(403, 'demo-restricted', 'The demo sends only to its own test receiver.');
      }
      const now = new Date().toISOString();
      const endpoint = {
        id: mockId(),
        url: body.url,
        description: body.description ?? null,
        events: body.events,
        active: true,
        disabledReason: null,
        createdAt: now,
        updatedAt: now,
      };
      db.endpoints.unshift(endpoint);
      return HttpResponse.json(
        { endpoint, secret: secret(), previousSecretExpiresAt: null },
        { status: 201 },
      );
    }),
    http.patch(`${base}/webhook-endpoints/:id`, async ({ params, request }) => {
      const endpoint = db.endpoints.find((item) => item.id === params.id);
      if (!endpoint) return notFound();
      Object.assign(endpoint, await request.json());
      endpoint.disabledReason = endpoint.active ? null : 'OWNER';
      return HttpResponse.json(endpoint);
    }),
    http.delete(`${base}/webhook-endpoints/:id`, ({ params }) => {
      const index = db.endpoints.findIndex((item) => item.id === params.id);
      if (index < 0) return notFound();
      db.endpoints.splice(index, 1);
      return noContent();
    }),
    http.post(`${base}/webhook-endpoints/:id/rotate-secret`, ({ params }) => {
      const endpoint = db.endpoints.find((item) => item.id === params.id);
      if (!endpoint) return notFound();
      return HttpResponse.json({
        endpoint,
        secret: secret(),
        previousSecretExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      });
    }),
    http.post(`${base}/webhook-endpoints/:id/test`, ({ params }) => {
      const endpoint = db.endpoints.find((item) => item.id === params.id);
      if (!endpoint) return notFound();
      const data = { message: 'This is a test event.' };
      const delivery = db.deliver(endpoint, 'webhook.test', null, Date.now(), data);
      return HttpResponse.json(withoutDetail(delivery), { status: 202 });
    }),

    http.get(`${base}/webhook-deliveries`, ({ request }) => {
      db.tick();
      const params = new URL(request.url).searchParams;
      const rows = db.deliveries.filter(
        (item) =>
          (params.get('status') ?? item.status) === item.status &&
          (params.get('endpointId') ?? item.endpointId) === item.endpointId &&
          (params.get('shipmentId') ?? item.shipmentId) === item.shipmentId,
      );
      return paged(request.url, rows.map(withoutDetail));
    }),
    http.get(`${base}/webhook-deliveries/:id`, ({ params }) => {
      const delivery = db.deliveries.find((item) => item.id === params.id);
      return delivery ? HttpResponse.json(delivery) : notFound();
    }),
    http.post(`${base}/webhook-deliveries/:id/replay`, ({ params }) => {
      const original = db.deliveries.find((item) => item.id === params.id);
      if (!original) return notFound();
      if (original.status !== 'SUCCEEDED' && original.status !== 'FAILED') {
        return problem(409, 'delivery-in-flight', 'The delivery has not finished yet.');
      }
      const endpoint = db.endpoints.find((item) => item.id === original.endpointId);
      if (!endpoint?.active) return problem(409, 'endpoint-inactive', 'The endpoint is off.');
      const replay = db.deliver(
        endpoint,
        original.eventType,
        null,
        Date.now(),
        null,
        null,
        original,
      );
      return HttpResponse.json(withoutDetail(replay), { status: 202 });
    }),

    http.get(`${base}/test-receiver`, () =>
      HttpResponse.json({ url: db.receiverUrl, mode: db.receiverMode }),
    ),
    http.put(`${base}/test-receiver`, async ({ request }) => {
      const { mode } = (await request.json()) as { mode: typeof db.receiverMode };
      db.receiverMode = mode;
      return HttpResponse.json({ url: db.receiverUrl, mode });
    }),
    http.get(`${base}/test-receiver/messages`, ({ request }) => {
      db.tick();
      return paged(request.url, db.messages);
    }),

    http.get(`${base}/insights/summary`, () => HttpResponse.json(db.summary())),
    http.get(`${base}/insights/stuck`, ({ request }) => insights(request.url, 'STUCK')),
    http.get(`${base}/insights/failed-deliveries`, ({ request }) =>
      insights(request.url, 'FAILED_DELIVERY'),
    ),
    http.get(`${base}/insights/carrier-performance`, ({ request }) => {
      const periodDays = Number(new URL(request.url).searchParams.get('periodDays') ?? 30);
      return HttpResponse.json({
        periodDays,
        generatedAt: new Date().toISOString(),
        carriers: db.performance(periodDays),
      });
    }),

    http.get(`${base}/simulator/scenarios`, () => HttpResponse.json({ data: SCENARIOS })),
    http.post(`${base}/simulator/shipments`, async ({ request }) => {
      const blocked = denied('shipments.write');
      if (blocked) return blocked;
      const body = (await request.json()) as {
        scenario: Scenario;
        count: number;
        timeScale: number;
        reference?: string;
      };
      const data = Array.from({ length: body.count }, () => {
        const seed = 1000 + db.journeys.length;
        const created = db.addJourney(
          body.scenario,
          Date.now(),
          body.timeScale,
          seed,
          body.reference ?? `SIM-${seed}`,
        );
        return db.shipment(created);
      });
      return HttpResponse.json({ data }, { status: 201 });
    }),
  ];
}

/** List rows and action results leave out the body and the attempts. */
function withoutDetail(delivery: WebhookDeliveryDetail): WebhookDelivery {
  const summary: Partial<WebhookDeliveryDetail> = { ...delivery };
  delete summary.requestBody;
  delete summary.attempts;
  return summary as WebhookDelivery;
}
