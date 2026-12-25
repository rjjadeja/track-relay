import type { RawEvent } from '../carriers/adapter.js';
import { sha256Hex } from '../common/hash.js';
import { cut, normLocation, normText, phraseKey } from './text.js';

export type TimePrecision = 'second' | 'minute';

const EARLIEST = Date.UTC(2000, 0, 1);
const MAX_FUTURE_MS = 15 * 60_000;
const PRECISION_MS: Record<TimePrecision, number> = { second: 1000, minute: 60_000 };

export interface PreparedEvent {
  rawStatus: string;
  rawStatusNorm: string;
  phraseKey: string;
  remark: string | null;
  location: string | null;
  locationNorm: string;
  eventTime: Date;
  dedupeTime: Date;
  eventHash: string;
}

export interface EventIdentity {
  rawStatusNorm: string;
  dedupeTime: Date;
  locationNorm: string;
  eventHash: string;
}

export function cutTime(time: Date, precision: TimePrecision): Date {
  const unit = PRECISION_MS[precision];
  return new Date(Math.floor(time.getTime() / unit) * unit);
}

/** Identity of an event. Spelling, time zone and milliseconds do not change it. */
export function eventHash(input: {
  carrierCode: string;
  trackingNumber: string;
  rawStatusNorm: string;
  dedupeTime: Date;
  locationNorm: string;
}): string {
  const time = `${input.dedupeTime.toISOString().slice(0, 19)}Z`;
  return sha256Hex(
    [
      'v1',
      input.carrierCode,
      input.trackingNumber,
      input.rawStatusNorm,
      time,
      input.locationNorm,
    ].join('\n'),
  );
}

export interface PrepareContext {
  carrierCode: string;
  trackingNumber: string;
  precision: TimePrecision;
  now: Date;
}

/** Normalises the events of a payload, oldest first, and explains which ones were skipped. */
export function prepareEvents(events: RawEvent[], context: PrepareContext) {
  const prepared: PreparedEvent[] = [];
  const skipped: string[] = [];
  for (const event of events) {
    const problem = problemOf(event, context.now);
    if (problem) skipped.push(problem);
    else prepared.push(prepare(event, context));
  }
  prepared.sort((left, right) => left.eventTime.getTime() - right.eventTime.getTime());
  return { prepared, skipped };
}

function problemOf(event: RawEvent, now: Date): string | undefined {
  const time = event.eventTime.getTime();
  if (Number.isNaN(time)) return 'Event without a readable time';
  if (time < EARLIEST) return 'Event before the year 2000';
  if (time > now.getTime() + MAX_FUTURE_MS) return 'Event in the future';
  if (normText(event.rawStatus) === '') return 'Event without a status text';
  return undefined;
}

function prepare(event: RawEvent, context: PrepareContext): PreparedEvent {
  const rawStatusNorm = cut(normText(event.rawStatus), 255);
  const locationNorm = cut(normLocation(event.location), 200);
  const dedupeTime = cutTime(event.eventTime, context.precision);
  return {
    rawStatus: cut(clean(event.rawStatus), 255),
    rawStatusNorm,
    phraseKey: phraseKey(event.rawStatus),
    remark: cut(clean(event.remark ?? ''), 1000) || null,
    location: locationNorm === '' ? null : cut(clean(event.location ?? ''), 200),
    locationNorm,
    eventTime: event.eventTime,
    dedupeTime,
    eventHash: eventHash({ ...context, rawStatusNorm, dedupeTime, locationNorm }),
  };
}

function clean(value: string): string {
  return value.replaceAll('\u0000', '').trim();
}

/** Finds the known event that `event` repeats, also when one of them lacks the location. */
export function findDuplicate<T extends EventIdentity>(known: T[], event: EventIdentity) {
  return known.find(
    (other) =>
      other.eventHash === event.eventHash ||
      (other.rawStatusNorm === event.rawStatusNorm &&
        other.dedupeTime.getTime() === event.dedupeTime.getTime() &&
        (other.locationNorm === '' ||
          event.locationNorm === '' ||
          other.locationNorm === event.locationNorm)),
  );
}
