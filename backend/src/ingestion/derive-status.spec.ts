import { describe, expect, it } from '@jest/globals';
import type { CanonicalStatus } from '../common/status.js';
import { deriveStatus, StatusEvent } from './derive-status.js';

const event = (index: number, time: string, status: CanonicalStatus, location?: string) => ({
  id: `event-${index}`,
  status,
  eventTime: new Date(`2026-01-15T${time}:00Z`),
  arrivalSeq: BigInt(index),
  location: location ?? null,
});

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, index) =>
    permutations(items.toSpliced(index, 1)).map((rest) => [item, ...rest]),
  );
}

describe('AC-14.3 status derivation', () => {
  const vectors: [string, [string, CanonicalStatus][], CanonicalStatus][] = [
    [
      'a late scan',
      [
        ['10:00', 'IN_TRANSIT'],
        ['12:00', 'DELIVERED'],
        ['11:00', 'OUT_FOR_DELIVERY'],
      ],
      'DELIVERED',
    ],
    [
      'a tie, attempt first',
      [
        ['10:00', 'FAILED_ATTEMPT'],
        ['10:00', 'RTO_INITIATED'],
      ],
      'RTO_INITIATED',
    ],
    [
      'an unknown scan at the end',
      [
        ['10:00', 'OUT_FOR_DELIVERY'],
        ['11:00', 'UNKNOWN'],
      ],
      'OUT_FOR_DELIVERY',
    ],
    ['only an unknown scan', [['10:00', 'UNKNOWN']], 'UNKNOWN'],
    [
      'a return leg',
      [
        ['10:00', 'RTO_INITIATED'],
        ['11:00', 'IN_TRANSIT'],
        ['12:00', 'DELIVERED'],
      ],
      'RTO_DELIVERED',
    ],
    [
      'a scan after the delivery',
      [
        ['10:00', 'DELIVERED'],
        ['11:00', 'IN_TRANSIT'],
      ],
      'IN_TRANSIT',
    ],
    [
      'a return leg on the way',
      [
        ['10:00', 'RTO_INITIATED'],
        ['11:00', 'OUT_FOR_DELIVERY'],
      ],
      'RTO_INITIATED',
    ],
    [
      'a loss on the return leg',
      [
        ['10:00', 'RTO_INITIATED'],
        ['11:00', 'EXCEPTION'],
      ],
      'EXCEPTION',
    ],
  ];

  it.each(vectors)('gives the right status for %s in any order', (_name, steps, expected) => {
    for (const order of permutations(steps)) {
      const events = order.map(([time, status], index) => event(index, time, status));
      expect(deriveStatus(events).status).toBe(expected);
    }
  });

  it('uses the order of arrival only between equal events', () => {
    const events = [event(2, '10:00', 'IN_TRANSIT', 'B'), event(1, '10:00', 'IN_TRANSIT', 'A')];
    expect(deriveStatus(events)).toMatchObject({ eventId: 'event-2', lastLocation: 'B' });
  });

  it('takes time and place from the latest event, also when it is unknown', () => {
    const events: StatusEvent[] = [
      event(1, '10:00', 'IN_TRANSIT', 'Pune'),
      event(2, '11:00', 'UNKNOWN', 'Nagpur'),
      event(3, '12:00', 'UNKNOWN'),
    ];
    expect(deriveStatus(events)).toEqual({
      status: 'IN_TRANSIT',
      eventId: 'event-1',
      lastEventAt: events[2]!.eventTime,
      lastLocation: 'Nagpur',
    });
  });

  it('is unknown without events', () => {
    expect(deriveStatus([])).toEqual({
      status: 'UNKNOWN',
      eventId: null,
      lastEventAt: null,
      lastLocation: null,
    });
  });
});
