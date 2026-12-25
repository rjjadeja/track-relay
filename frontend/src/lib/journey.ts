import type { CanonicalStatus, Shipment, TrackingEvent } from '../api/types';

const TERMINAL: ReadonlySet<CanonicalStatus> = new Set(['DELIVERED', 'RTO_DELIVERED', 'CANCELLED']);

export const isTerminal = (status: CanonicalStatus): boolean => TERMINAL.has(status);

/** Station on the five stop line that a status belongs to, or null when it has no place on it. */
export function stationOf(status: CanonicalStatus): number | null {
  switch (status) {
    case 'INFO_RECEIVED':
      return 0;
    case 'PICKED_UP':
      return 1;
    case 'IN_TRANSIT':
    case 'EXCEPTION':
      return 2;
    case 'OUT_FOR_DELIVERY':
    case 'FAILED_ATTEMPT':
    case 'RTO_INITIATED':
      return 3;
    case 'DELIVERED':
      return 4;
    case 'RTO_DELIVERED':
      return 0;
    case 'CANCELLED':
    case 'UNKNOWN':
      return null;
  }
}

/** Newest first by event time. Events of the same moment keep the order of the API. */
export function newestFirst<T extends Pick<TrackingEvent, 'eventTime'>>(events: readonly T[]): T[] {
  return [...events].sort((a, b) => Date.parse(b.eventTime) - Date.parse(a.eventTime));
}

const LATE_MARGIN_MS = 1_000;

/**
 * Ids of events that reached the system after an event that happened later. They are put in
 * their right place, and the timeline says so.
 */
export function arrivedLate(
  events: readonly Pick<TrackingEvent, 'id' | 'eventTime' | 'receivedAt'>[],
): Set<string> {
  const late = new Set<string>();
  let earliestArrivalOfNewer = Infinity;
  for (const event of newestFirst(events)) {
    const received = Date.parse(event.receivedAt);
    if (received > earliestArrivalOfNewer + LATE_MARGIN_MS) late.add(event.id);
    earliestArrivalOfNewer = Math.min(earliestArrivalOfNewer, received);
  }
  return late;
}

export interface JourneyLeg {
  id: string;
  status: CanonicalStatus;
  from: string;
  /** Journey time until the next event, or until now for the last one. */
  seconds: number;
  open: boolean;
  location: string | null;
}

/** Time between events, oldest first, in journey time. Neighbours of equal status are joined. */
export function journeyLegs(
  events: readonly Pick<TrackingEvent, 'id' | 'status' | 'eventTime' | 'location'>[],
  timeScale: number,
  now: number,
): JourneyLeg[] {
  const ordered = newestFirst(events).reverse();
  const legs: JourneyLeg[] = [];
  ordered.forEach((event, index) => {
    const next = ordered[index + 1];
    const finished = next === undefined && isTerminal(event.status);
    const end = next ? Date.parse(next.eventTime) : now;
    const seconds = finished
      ? 0
      : Math.max(0, ((end - Date.parse(event.eventTime)) / 1000) * timeScale);
    const previous = legs.at(-1);
    if (previous?.status === event.status) {
      previous.seconds += seconds;
      previous.location = event.location ?? previous.location;
      previous.open = next === undefined && !finished;
      return;
    }
    legs.push({
      id: event.id,
      status: event.status,
      from: event.eventTime,
      seconds,
      open: next === undefined && !finished,
      location: event.location,
    });
  });
  return legs;
}

export const LIVE_INTERVAL_MS = 5_000;
export const IDLE_INTERVAL_MS = 30_000;

/** Simulated journeys change within seconds, real ones within hours. */
export function shipmentInterval(
  shipments: readonly Pick<Shipment, 'simulated' | 'trackingState'>[] | undefined,
): number {
  const moving = shipments?.some((s) => s.simulated && s.trackingState === 'ACTIVE') ?? false;
  return moving ? LIVE_INTERVAL_MS : IDLE_INTERVAL_MS;
}

export function deliveryInterval(deliveries: readonly { status: string }[] | undefined): number {
  const unfinished =
    deliveries?.some((d) => d.status !== 'SUCCEEDED' && d.status !== 'FAILED') ?? false;
  return unfinished ? LIVE_INTERVAL_MS : IDLE_INTERVAL_MS;
}
