import type {
  ApiKey,
  CanonicalStatus,
  Carrier,
  CarrierAccount,
  CarrierPerformance,
  Insight,
  Role,
  Scenario,
  Shipment,
  ShipmentDetail,
  StatusMapping,
  Summary,
  TestReceiverMessage,
  TestReceiverMode,
  TrackingEvent,
  User,
  WebhookDeliveryDetail,
  WebhookEndpoint,
} from '../api/types';
import { isTerminal } from '../lib/journey';
import { ALL_STATUSES } from '../lib/status';
import { classify, PHRASES, SCRIPTS, seededRandom, trackingNumberFor, type Step } from './scripts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const STUCK_LIMIT_SECONDS = 72 * 3600;
const RECEIVER_URL = 'http://localhost:8082/api/v1/test-receiver/mock-receiver-token';
const SIMULATOR = { code: 'simulator', name: 'Simulator' };

export interface MockOptions {
  demo?: boolean;
  role?: Role;
  empty?: boolean;
}

interface Journey {
  id: string;
  publicId: string;
  scenario: Scenario | null;
  carrier: { code: string; name: string };
  trackingNumber: string;
  reference: string | null;
  title: string | null;
  startedAt: number;
  createdAt: number;
  timeScale: number;
  steps: Step[];
  announced: number;
}

let serial = 0;
export function mockId(): string {
  serial += 1;
  return `01945c1e-7c5a-7c11-8a00-${serial.toString(16).padStart(12, '0')}`;
}
const iso = (time: number) => new Date(time).toISOString();

const RANK: Record<CanonicalStatus, number> = {
  UNKNOWN: 0,
  INFO_RECEIVED: 10,
  PICKED_UP: 20,
  IN_TRANSIT: 30,
  EXCEPTION: 35,
  OUT_FOR_DELIVERY: 40,
  FAILED_ATTEMPT: 50,
  RTO_INITIATED: 60,
  CANCELLED: 70,
  DELIVERED: 80,
  RTO_DELIVERED: 90,
};

function deriveStatus(events: TrackingEvent[]): CanonicalStatus {
  const known = events
    .filter((event) => event.status !== 'UNKNOWN')
    .sort(
      (a, b) =>
        Date.parse(a.eventTime) - Date.parse(b.eventTime) || RANK[a.status] - RANK[b.status],
    );
  const latest = known.at(-1);
  if (!latest) return 'UNKNOWN';
  if (!known.slice(0, -1).some((event) => event.status === 'RTO_INITIATED')) return latest.status;
  if (latest.status === 'DELIVERED') return 'RTO_DELIVERED';
  const onTheWay: CanonicalStatus[] = [
    'PICKED_UP',
    'IN_TRANSIT',
    'OUT_FOR_DELIVERY',
    'FAILED_ATTEMPT',
  ];
  return onTheWay.includes(latest.status) ? 'RTO_INITIATED' : latest.status;
}

/** An in memory stand in for the API, with journeys that move while the page is open. */
export class MockDb {
  readonly tenant;
  readonly users: User[];
  readonly journeys: Journey[] = [];
  readonly mappings: StatusMapping[] = [];
  readonly keys: ApiKey[] = [];
  readonly endpoints: WebhookEndpoint[] = [];
  readonly deliveries: WebhookDeliveryDetail[] = [];
  readonly messages: TestReceiverMessage[] = [];
  readonly accounts: CarrierAccount[] = [];
  readonly lastRefresh = new Map<string, number>();
  receiverMode: TestReceiverMode = 'OK';
  readonly receiverUrl = RECEIVER_URL;

  constructor(options: MockOptions = {}) {
    const now = Date.now();
    const demo = options.demo ?? true;
    this.tenant = {
      id: mockId(),
      name: demo ? 'Demo Store' : 'Test Workspace',
      isDemo: demo,
      createdAt: iso(now - 60 * DAY),
    };
    this.users = [
      {
        id: mockId(),
        email: demo ? 'demo@trackrelay.example' : 'owner@example.com',
        name: demo ? 'Demo User' : 'Test Owner',
        role: options.role ?? 'OWNER',
        createdAt: iso(now - 60 * DAY),
      },
    ];
    this.accounts.push({
      carrier: SIMULATOR,
      status: 'ACTIVE',
      configuredFields: ['webhookSecret'],
      inboundWebhookUrl: `http://localhost:8082/api/v1/hooks/simulator/${'5e'.repeat(24)}`,
      webhookVerification: 'CONFIGURED',
      simulatorWebhookSecret: `whsec_${'A'.repeat(43)}=`,
      managed: true,
      createdAt: iso(now - 60 * DAY),
      updatedAt: iso(now - 60 * DAY),
    });
    for (const [example, status] of Object.entries(PHRASES)) this.addMapping(example, status, now);
    if (!options.empty) this.seed(now);
  }

  private addMapping(example: string, status: CanonicalStatus, now: number): void {
    const unknown = status === 'UNKNOWN';
    this.mappings.push({
      id: mockId(),
      carrier: SIMULATOR,
      phrase: example.toUpperCase(),
      example,
      status,
      suggestedStatus: unknown ? 'IN_TRANSIT' : null,
      source: unknown ? 'AI' : 'RULE',
      confidence: unknown ? 0.72 : 1,
      reviewed: !unknown,
      aiState: unknown ? 'LOW_CONFIDENCE' : 'NOT_NEEDED',
      occurrences: 0,
      reviewedBy: null,
      reviewedAt: null,
      createdAt: iso(now - 40 * DAY),
    });
  }

  private seed(now: number): void {
    const history: Scenario[] = Array.from({ length: 60 }, (_, index) => {
      if (index % 15 === 4) return 'DUPLICATE_AND_OUT_OF_ORDER';
      if (index % 7 === 3) return 'TWO_FAILED_ATTEMPTS_THEN_RTO';
      return index % 7 === 5 ? 'DELAYED_IN_TRANSIT' : 'NORMAL_DELIVERY';
    });
    history.forEach((scenario, index) => {
      this.addJourney(scenario, now - 45 * DAY + (index * 37 * DAY) / 60, 1, index + 1);
    });
    this.addJourney('STUCK_NO_UPDATES', now - 9 * DAY, 1, 61);
    this.addJourney('STUCK_NO_UPDATES', now - 6 * DAY, 1, 62);
    const moving: [Scenario, number][] = [
      ['NORMAL_DELIVERY', 0.1],
      ['DELAYED_IN_TRANSIT', 0.42],
      ['TWO_FAILED_ATTEMPTS_THEN_RTO', 0.55],
      ['DUPLICATE_AND_OUT_OF_ORDER', 0.3],
      ['NORMAL_DELIVERY', 0.92],
      ['TWO_FAILED_ATTEMPTS_THEN_RTO', 0.72],
    ];
    moving.forEach(([scenario, progress], index) => {
      const hours = SCRIPTS[scenario].at(-1)?.hour ?? 56;
      this.addJourney(scenario, now - (hours * HOUR * progress) / 60, 60, 63 + index);
    });

    this.endpoints.push({
      id: mockId(),
      url: RECEIVER_URL,
      description: 'Test receiver of this workspace',
      events: ['shipment.status_changed', 'shipment.stuck'],
      active: true,
      disabledReason: null,
      createdAt: iso(now - 2 * HOUR),
      updatedAt: iso(now - 2 * HOUR),
    });
    this.journeys.forEach((journey) => {
      journey.announced = journey.timeScale === 1 ? journey.steps.length : 0;
    });
    this.tick(now);
    const [first, second] = this.deliveries.slice(1);
    if (first) this.failDelivery(first, 'FAILED', 8);
    if (second) this.failDelivery(second, 'RETRYING', 3);
    this.keys.push(
      {
        id: mockId(),
        name: 'Order system',
        prefix: 'tr_3f9a1c02',
        scope: 'READ_WRITE',
        createdAt: iso(now - 5 * HOUR),
        lastUsedAt: iso(now - 4 * 60_000),
        expiresAt: null,
        revokedAt: null,
      },
      {
        id: mockId(),
        name: 'Reporting',
        prefix: 'tr_b81e44d7',
        scope: 'READ',
        createdAt: iso(now - 5.5 * HOUR),
        lastUsedAt: null,
        expiresAt: iso(now + 30 * DAY),
        revokedAt: null,
      },
    );
  }

  private failDelivery(
    delivery: WebhookDeliveryDetail,
    status: 'FAILED' | 'RETRYING',
    attempts: number,
  ): void {
    const started = Date.now() - (status === 'FAILED' ? 22 * HOUR : 5 * 60_000);
    const delays = [0, 30, 150, 750, 2550, 9750, 31_350, 74_550];
    Object.assign(delivery, {
      createdAt: iso(started),
      status,
      attemptCount: attempts,
      responseCode: 500,
      lastError: 'HTTP_STATUS',
      completedAt: status === 'FAILED' ? iso(started + 74_551_000) : null,
      nextAttemptAt: status === 'RETRYING' ? iso(Date.now() + 9 * 60_000) : null,
      attempts: Array.from({ length: attempts }, (_, index) => ({
        attempt: index + 1,
        startedAt: iso(started + (delays[index] ?? 0) * 1000),
        durationMs: 40 + index * 7,
        responseCode: 500,
        error: 'HTTP_STATUS',
        responseExcerpt: '{"error":"receiver is in FAIL mode"}',
      })),
    } satisfies Partial<WebhookDeliveryDetail>);
  }

  addJourney(
    scenario: Scenario,
    startedAt: number,
    timeScale: number,
    seed: number,
    reference?: string,
  ): Journey {
    const random = seededRandom(seed);
    let offset = 0;
    let previousHour = 0;
    const steps = SCRIPTS[scenario].map((step) => {
      const delay = (step.seenHour ?? step.hour) - step.hour;
      offset += (step.hour - previousHour) * (0.8 + 0.4 * random());
      previousHour = step.hour;
      return { ...step, hour: offset, seenHour: offset + delay };
    });
    return this.register({
      scenario,
      carrier: SIMULATOR,
      trackingNumber: trackingNumberFor(scenario, seed),
      reference: reference ?? `DEMO-${String(seed).padStart(4, '0')}`,
      title: null,
      startedAt,
      timeScale,
      steps,
    });
  }

  register(input: Omit<Journey, 'id' | 'publicId' | 'announced' | 'createdAt'>): Journey {
    const id = mockId();
    const journey: Journey = {
      ...input,
      id,
      publicId: `mock${id.slice(-12)}public`,
      createdAt: input.startedAt,
      announced: 0,
    };
    this.journeys.push(journey);
    return journey;
  }

  eventsOf(journey: Journey, now = Date.now()): TrackingEvent[] {
    const at = (hour: number) => journey.startedAt + (hour * HOUR) / journey.timeScale;
    return journey.steps
      .map((step, index) => ({ step, index, seen: at(step.seenHour ?? step.hour) }))
      .filter(({ seen }) => seen <= now)
      .map(({ step, index, seen }): TrackingEvent => {
        const mapping = this.mappings.find((item) => item.example === step.raw);
        return {
          id: `${journey.id.slice(0, 24)}e${index.toString(16)}${journey.id.slice(-10)}`,
          status: mapping?.status ?? 'UNKNOWN',
          rawStatus: step.raw,
          remark: step.remark ?? null,
          location: step.location,
          eventTime: iso(at(step.hour)),
          receivedAt: iso(seen + 900),
          source: index % 3 === 1 ? 'POLL' : 'WEBHOOK',
          mapping: {
            id: mapping?.id ?? journey.id,
            source: mapping?.source ?? 'RULE',
            confidence: mapping?.confidence ?? 1,
            reviewed: mapping?.reviewed ?? true,
          },
        };
      })
      .sort((a, b) => Date.parse(b.eventTime) - Date.parse(a.eventTime));
  }

  insightsOf(journey: Journey, now = Date.now()): Insight[] {
    const events = this.eventsOf(journey, now);
    const finished = isTerminal(deriveStatus(events));
    const insights = events
      .filter((event) => event.status === 'FAILED_ATTEMPT')
      .map((event): Insight => {
        const [category, suggestedAction] = classify(event.remark ?? undefined);
        return {
          id: event.id,
          type: 'FAILED_DELIVERY',
          state: finished ? 'RESOLVED' : 'OPEN',
          detectedAt: event.receivedAt,
          resolvedAt: finished ? (events[0]?.receivedAt ?? null) : null,
          explanation: 'The delivery attempt failed.',
          explanationSource: 'RULE',
          silenceSeconds: null,
          thresholdSeconds: null,
          remark: event.remark,
          category,
          suggestedAction,
          classificationPending: false,
        };
      });
    const latest = events[0];
    if (latest && !finished) {
      const silence = Math.round(((now - Date.parse(latest.eventTime)) / 1000) * journey.timeScale);
      if (silence > STUCK_LIMIT_SECONDS) {
        insights.unshift({
          id: `${journey.id.slice(0, 24)}ff${journey.id.slice(-10)}`,
          type: 'STUCK',
          state: 'OPEN',
          detectedAt: iso(
            Date.parse(latest.eventTime) + (STUCK_LIMIT_SECONDS * 1000) / journey.timeScale,
          ),
          resolvedAt: null,
          explanation: `No update for ${Math.floor(silence / 3600)} hours since "${latest.rawStatus}". The usual limit is 72 hours.`,
          explanationSource: 'TEMPLATE',
          silenceSeconds: silence,
          thresholdSeconds: STUCK_LIMIT_SECONDS,
          remark: null,
          category: null,
          suggestedAction: null,
          classificationPending: false,
        });
      }
    }
    return insights;
  }

  shipment(journey: Journey, now = Date.now()): Shipment {
    const events = this.eventsOf(journey, now);
    const status = deriveStatus(events);
    const latest = events[0];
    const finished = isTerminal(status);
    const open = this.insightsOf(journey, now).filter((insight) => insight.state === 'OPEN');
    return {
      id: journey.id,
      publicId: journey.publicId,
      publicUrl: `http://localhost:5182/t/${journey.publicId}`,
      carrier: journey.carrier,
      trackingNumber: journey.trackingNumber,
      reference: journey.reference,
      title: journey.title,
      status,
      statusSequence: new Set(events.map((event) => event.status)).size,
      statusChangedAt: latest?.eventTime ?? null,
      lastEventAt: latest?.eventTime ?? null,
      lastLocation: latest?.location ?? null,
      trackingState: finished ? 'COMPLETED' : 'ACTIVE',
      nextPollAt: finished ? null : iso(now + 12_000),
      lastPolledAt: iso(now - 9_000),
      pollFailures: 0,
      simulated: journey.scenario !== null,
      timeScale: journey.timeScale,
      openInsights: [...new Set(open.map((insight) => insight.type))],
      createdAt: iso(journey.createdAt),
    };
  }

  shipments(): Shipment[] {
    return this.journeys
      .map((journey) => this.shipment(journey))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  detail(journey: Journey): ShipmentDetail {
    const events = this.eventsOf(journey);
    return {
      ...this.shipment(journey),
      events: events.slice(0, 50),
      eventCount: events.length,
      insights: this.insightsOf(journey),
    };
  }

  mappingList(): StatusMapping[] {
    const counts = new Map<string, number>();
    for (const journey of this.journeys) {
      for (const event of this.eventsOf(journey)) {
        counts.set(event.rawStatus, (counts.get(event.rawStatus) ?? 0) + 1);
      }
    }
    return this.mappings.map((mapping) => ({
      ...mapping,
      occurrences: counts.get(mapping.example) ?? 0,
    }));
  }

  summary(): Summary {
    const shipments = this.shipments();
    const insights = this.journeys.flatMap((journey) => this.insightsOf(journey));
    const open = (type: Insight['type']) =>
      insights.filter((insight) => insight.type === type && insight.state === 'OPEN').length;
    const weekAgo = Date.now() - 7 * DAY;
    return {
      totalShipments: shipments.length,
      activeShipments: shipments.filter((item) => !isTerminal(item.status)).length,
      deliveredLast7Days: shipments.filter(
        (item) => item.status === 'DELIVERED' && Date.parse(item.lastEventAt ?? '') > weekAgo,
      ).length,
      byStatus: ALL_STATUSES.map((status) => ({
        status,
        count: shipments.filter((item) => item.status === status).length,
      })),
      openStuck: open('STUCK'),
      openFailedDeliveries: open('FAILED_DELIVERY'),
      mappingsToReview: this.mappingList().filter((item) => !item.reviewed && item.occurrences > 0)
        .length,
      failedWebhookDeliveriesLast24h: this.deliveries.filter((item) => item.status === 'FAILED')
        .length,
    };
  }

  performance(periodDays: number): CarrierPerformance[] {
    const since = Date.now() - periodDays * DAY;
    const journeys = this.journeys.filter((journey) => journey.createdAt >= since);
    if (journeys.length === 0) return [];
    const transit = (journey: Journey): number | null => {
      const events = this.eventsOf(journey).reverse();
      const from = events.find((event) => event.status === 'PICKED_UP');
      const to = events.find((event) => event.status === 'DELIVERED');
      if (!from || !to) return null;
      const elapsed = Date.parse(to.eventTime) - Date.parse(from.eventTime);
      return (elapsed / HOUR) * journey.timeScale;
    };
    const quantile = (group: Journey[], q: number): number | null => {
      const hours = group.map(transit).filter((value) => value !== null);
      hours.sort((a, b) => a - b);
      return hours[Math.floor((hours.length - 1) * q)] ?? null;
    };
    const statuses = journeys.map((journey) => this.shipment(journey).status);
    const delivered = statuses.filter((status) => status === 'DELIVERED').length;
    const returned = statuses.filter((status) => status === 'RTO_DELIVERED').length;
    const failed = journeys.filter((journey) =>
      this.eventsOf(journey).some((event) => event.status === 'FAILED_ATTEMPT'),
    ).length;
    const weeks = new Map<string, Journey[]>();
    for (const journey of journeys) {
      const day = new Date(journey.createdAt);
      day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
      const week = day.toISOString().slice(0, 10);
      weeks.set(week, [...(weeks.get(week) ?? []), journey]);
    }
    return [
      {
        carrier: SIMULATOR,
        shipments: journeys.length,
        delivered,
        returned,
        inProgress: journeys.length - delivered - returned,
        deliveredRate: delivered + returned === 0 ? null : delivered / (delivered + returned),
        failedAttemptRate: failed / journeys.length,
        medianTransitHours: quantile(journeys, 0.5),
        p95TransitHours: quantile(journeys, 0.95),
        openStuck: journeys.filter((journey) =>
          this.shipment(journey).openInsights.includes('STUCK'),
        ).length,
        weekly: [...weeks.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([weekStart, group]) => ({
            weekStart,
            shipments: group.length,
            delivered: group.filter((item) => this.shipment(item).status === 'DELIVERED').length,
            medianTransitHours: quantile(group, 0.5),
          })),
      },
    ];
  }

  carriers(): Carrier[] {
    const real = (code: string, name: string, labels: [string, string, boolean][]): Carrier => ({
      code,
      name,
      availability: 'AVAILABLE',
      configured: this.accounts.some((item) => item.carrier.code === code),
      capabilities: { polling: true, webhooks: true, batchSize: 50 },
      credentialFields: labels.map(([field, label, required]) => ({
        name: field,
        label,
        secret: field !== 'email',
        required,
      })),
      documentationUrl: `https://${code}.example/docs`,
      health: 'OPERATIONAL',
      pausedUntil: null,
    });
    const stub = (code: string, name: string): Carrier => ({
      ...real(code, name, []),
      availability: 'STUB',
      capabilities: { polling: false, webhooks: false, batchSize: 1 },
      documentationUrl: null,
    });
    return [
      stub('bluedart', 'Blue Dart'),
      real('delhivery', 'Delhivery', [
        ['apiToken', 'API token', true],
        ['webhookToken', 'Webhook token', false],
      ]),
      stub('shadowfax', 'Shadowfax'),
      real('shiprocket', 'Shiprocket', [
        ['email', 'API user email', true],
        ['password', 'API user password', true],
        ['webhookToken', 'Webhook token', false],
      ]),
      { ...real('simulator', 'Simulator', []), documentationUrl: null },
    ];
  }

  /** Sends webhooks for events that became visible since the last call. */
  tick(now = Date.now()): void {
    for (const journey of this.journeys) {
      const events = this.eventsOf(journey, now).reverse();
      for (const event of events.slice(journey.announced)) {
        for (const endpoint of this.endpoints.filter((item) => item.active)) {
          this.deliver(
            endpoint,
            'shipment.status_changed',
            journey,
            Date.parse(event.receivedAt),
            {
              cause: 'TRACKING_UPDATE',
              shipment: {
                id: journey.id,
                publicId: journey.publicId,
                carrier: journey.carrier.code,
                trackingNumber: journey.trackingNumber,
                reference: journey.reference,
                status: event.status,
                lastEventAt: event.eventTime,
              },
            },
            event.status,
          );
        }
      }
      journey.announced = Math.max(journey.announced, events.length);
    }
    const newest = (a: { createdAt: string }, b: { createdAt: string }) =>
      Date.parse(b.createdAt) - Date.parse(a.createdAt);
    this.deliveries.sort(newest);
    this.messages.sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
    this.messages.splice(50);
  }

  deliver(
    endpoint: WebhookEndpoint,
    eventType: string,
    journey: Journey | null,
    time: number,
    data: unknown,
    eventStatus: CanonicalStatus | null = null,
    replayOf: WebhookDeliveryDetail | null = null,
  ): WebhookDeliveryDetail {
    const eventId = replayOf?.eventId ?? `evt_${mockId()}`;
    const body =
      replayOf?.requestBody ??
      JSON.stringify({ id: eventId, type: eventType, timestamp: iso(time), data });
    const accepted = this.receiverMode === 'OK';
    const responseCode = accepted ? 200 : 500;
    const delivery: WebhookDeliveryDetail = {
      id: mockId(),
      endpointId: endpoint.id,
      endpointUrl: endpoint.url,
      eventId,
      eventType,
      shipmentId: journey?.id ?? replayOf?.shipmentId ?? null,
      trackingNumber: journey?.trackingNumber ?? replayOf?.trackingNumber ?? null,
      eventStatus: eventStatus ?? replayOf?.eventStatus ?? null,
      status: accepted ? 'SUCCEEDED' : 'RETRYING',
      attemptCount: 1,
      maxAttempts: 8,
      responseCode,
      lastError: accepted ? null : 'HTTP_STATUS',
      nextAttemptAt: accepted ? null : iso(time + 30_000),
      replayOf: replayOf?.id ?? null,
      createdAt: iso(time),
      completedAt: accepted ? iso(time + 60) : null,
      requestBody: body,
      attempts: [
        {
          attempt: 1,
          startedAt: iso(time + 12),
          durationMs: 48,
          responseCode,
          error: accepted ? null : 'HTTP_STATUS',
          responseExcerpt: accepted ? '{"received":true}' : null,
        },
      ],
    };
    this.deliveries.unshift(delivery);
    this.messages.unshift({
      id: mockId(),
      webhookId: eventId,
      signatureValid: true,
      respondedWith: responseCode,
      body,
      receivedAt: iso(time + 30),
    });
    return delivery;
  }
}
