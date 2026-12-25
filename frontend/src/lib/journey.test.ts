import { describe, expect, it } from 'vitest';
import type { CanonicalStatus } from '../api/types';
import {
  arrivedLate,
  deliveryInterval,
  IDLE_INTERVAL_MS,
  journeyLegs,
  LIVE_INTERVAL_MS,
  newestFirst,
  shipmentInterval,
} from './journey';

const event = (id: string, status: CanonicalStatus, time: string, received = time) => ({
  id,
  status,
  location: null,
  eventTime: `2026-01-15T${time}:00.000Z`,
  receivedAt: `2026-01-15T${received}:01.000Z`,
});

describe('AC-10.1 timeline order', () => {
  it('puts the newest event first, whatever order they arrive in', () => {
    const events = [
      event('b', 'IN_TRANSIT', '11:00'),
      event('c', 'DELIVERED', '12:00'),
      event('a', 'PICKED_UP', '10:00'),
    ];
    expect(newestFirst(events).map((item) => item.id)).toEqual(['c', 'b', 'a']);
    expect(events[0]?.id).toBe('b');
  });

  it('keeps the order of the API for events of the same moment', () => {
    const events = [
      event('rto', 'RTO_INITIATED', '10:00'),
      event('fail', 'FAILED_ATTEMPT', '10:00'),
    ];
    expect(newestFirst(events).map((item) => item.id)).toEqual(['rto', 'fail']);
  });
});

describe('late events', () => {
  it('marks an event that was reported after a newer one', () => {
    const late = arrivedLate([
      event('out', 'OUT_FOR_DELIVERY', '11:00', '12:30'),
      event('done', 'DELIVERED', '12:00', '12:01'),
      event('hub', 'IN_TRANSIT', '10:00', '10:01'),
    ]);
    expect([...late]).toEqual(['out']);
  });

  it('marks nothing when one poll brought all events', () => {
    const together = ['10:00', '11:00', '12:00'].map((time, index) =>
      event(String(index), 'IN_TRANSIT', time, '13:00'),
    );
    expect(arrivedLate(together).size).toBe(0);
  });
});

describe('time per status', () => {
  const now = Date.parse('2026-01-15T13:00:00.000Z');

  it('joins neighbours of equal status and leaves the last one open', () => {
    const legs = journeyLegs(
      [
        event('c', 'IN_TRANSIT', '12:00'),
        event('b', 'IN_TRANSIT', '11:00'),
        event('a', 'PICKED_UP', '10:00'),
      ],
      1,
      now,
    );
    expect(legs.map(({ status, seconds, open }) => [status, seconds, open])).toEqual([
      ['PICKED_UP', 3600, false],
      ['IN_TRANSIT', 7200, true],
    ]);
  });

  it('stops the clock at a final status and counts in journey time', () => {
    const legs = journeyLegs(
      [event('b', 'DELIVERED', '11:00'), event('a', 'OUT_FOR_DELIVERY', '10:59')],
      720,
      now,
    );
    expect(legs.map(({ seconds, open }) => [seconds, open])).toEqual([
      [43_200, false],
      [0, false],
    ]);
  });
});

describe('refresh interval', () => {
  it('is short only while a simulated shipment moves or a delivery is unfinished', () => {
    expect(shipmentInterval([{ simulated: true, trackingState: 'ACTIVE' }])).toBe(LIVE_INTERVAL_MS);
    expect(shipmentInterval([{ simulated: true, trackingState: 'COMPLETED' }])).toBe(
      IDLE_INTERVAL_MS,
    );
    expect(shipmentInterval([{ simulated: false, trackingState: 'ACTIVE' }])).toBe(
      IDLE_INTERVAL_MS,
    );
    expect(shipmentInterval(undefined)).toBe(IDLE_INTERVAL_MS);
    expect(deliveryInterval([{ status: 'RETRYING' }])).toBe(LIVE_INTERVAL_MS);
    expect(deliveryInterval([{ status: 'FAILED' }, { status: 'SUCCEEDED' }])).toBe(
      IDLE_INTERVAL_MS,
    );
  });
});
