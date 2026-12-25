import type { CanonicalStatus } from '../common/status.js';

export interface StatusEvent {
  id: string;
  status: CanonicalStatus;
  eventTime: Date;
  arrivalSeq: bigint;
  location: string | null;
}

export interface DerivedStatus {
  status: CanonicalStatus;
  /** The event that the status comes from. */
  eventId: string | null;
  lastEventAt: Date | null;
  lastLocation: string | null;
}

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

/** Statuses that mean something else once the parcel is on its way back. */
const ON_RETURN_LEG: Partial<Record<CanonicalStatus, CanonicalStatus>> = {
  PICKED_UP: 'RTO_INITIATED',
  IN_TRANSIT: 'RTO_INITIATED',
  OUT_FOR_DELIVERY: 'RTO_INITIATED',
  FAILED_ATTEMPT: 'RTO_INITIATED',
  DELIVERED: 'RTO_DELIVERED',
};

export function compareEvents(left: StatusEvent, right: StatusEvent): number {
  return (
    left.eventTime.getTime() - right.eventTime.getTime() ||
    RANK[left.status] - RANK[right.status] ||
    (left.arrivalSeq < right.arrivalSeq ? -1 : 1)
  );
}

/** The status of a shipment, computed from all its events and not from their order of arrival. */
export function deriveStatus(events: StatusEvent[]): DerivedStatus {
  const ordered = [...events].sort(compareEvents);
  const latest = ordered.at(-1);
  if (!latest) return { status: 'UNKNOWN', eventId: null, lastEventAt: null, lastLocation: null };

  const known = ordered.filter((event) => event.status !== 'UNKNOWN');
  const decisive = known.at(-1) ?? latest;
  const isReturning = known.slice(0, -1).some((event) => event.status === 'RTO_INITIATED');
  return {
    status: (isReturning && ON_RETURN_LEG[decisive.status]) || decisive.status,
    eventId: decisive.id,
    lastEventAt: latest.eventTime,
    lastLocation: ordered.findLast((event) => event.location)?.location ?? null,
  };
}
