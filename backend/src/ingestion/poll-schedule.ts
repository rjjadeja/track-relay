import { addSeconds } from '../common/clock.js';
import { CanonicalStatus, isTerminal } from '../common/status.js';

const MINUTE = 60;
const HOUR = 3600;
const SHORTEST_SECONDS = 10;
const LONGEST_INTERVAL = 12 * HOUR;
const FIRST_FAILURE_DELAY = 5 * MINUTE;
const LONGEST_FAILURE_DELAY = 6 * HOUR;
const STALE_AFTER = 30 * 24 * HOUR;

const BASE_SECONDS: Partial<Record<CanonicalStatus, number>> = {
  OUT_FOR_DELIVERY: 15 * MINUTE,
  PICKED_UP: HOUR,
  IN_TRANSIT: HOUR,
  FAILED_ATTEMPT: HOUR,
  EXCEPTION: HOUR,
  INFO_RECEIVED: 2 * HOUR,
  UNKNOWN: 2 * HOUR,
  RTO_INITIATED: 3 * HOUR,
};

/** `fraction` in [0, 1) spreads the calls by 10 percent in both directions. */
function withJitter(seconds: number, fraction: number): number {
  return seconds * (0.9 + 0.2 * fraction);
}

export function pollIntervalSeconds(
  status: CanonicalStatus,
  unchangedPolls: number,
  timeScale: number,
  fraction: number,
): number {
  const base = BASE_SECONDS[status] ?? 0;
  const journey = Math.min(base * 1.5 ** Math.min(unchangedPolls, 10), LONGEST_INTERVAL);
  return withJitter(Math.max(journey / timeScale, SHORTEST_SECONDS), fraction);
}

/** Delay after the `failures`-th failed poll in a row. */
export function failureDelaySeconds(failures: number, timeScale: number, fraction: number): number {
  const delay = Math.min(FIRST_FAILURE_DELAY * 2 ** (failures - 1), LONGEST_FAILURE_DELAY);
  return withJitter(Math.max(delay / timeScale, SHORTEST_SECONDS), fraction);
}

/** The next poll, or `null` when the shipment is finished or has been silent for too long. */
export function nextPollAt(
  shipment: {
    status: CanonicalStatus;
    unchangedPolls: number;
    timeScale: number;
    lastEventAt: Date | null;
    createdAt: Date;
  },
  now: Date,
  fraction: number,
): Date | null {
  if (isTerminal(shipment.status)) return null;
  const silentSince = shipment.lastEventAt ?? shipment.createdAt;
  const silence = ((now.getTime() - silentSince.getTime()) / 1000) * shipment.timeScale;
  if (silence > STALE_AFTER) return null;
  return addSeconds(
    now,
    pollIntervalSeconds(shipment.status, shipment.unchangedPolls, shipment.timeScale, fraction),
  );
}
