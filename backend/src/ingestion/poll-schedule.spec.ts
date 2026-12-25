import { describe, expect, it } from '@jest/globals';
import { failureDelaySeconds, nextPollAt, pollIntervalSeconds } from './poll-schedule.js';

const MIDDLE = 0.5;
const MINUTE = 60;
const NOW = new Date('2026-01-15T00:00:00Z');

describe('AC-12.1 poll schedule', () => {
  it.each([
    ['OUT_FOR_DELIVERY', 15],
    ['IN_TRANSIT', 60],
    ['UNKNOWN', 120],
    ['RTO_INITIATED', 180],
  ] as const)('polls %s every %i minutes', (status, minutes) => {
    expect(pollIntervalSeconds(status, 0, 1, MIDDLE)).toBeCloseTo(minutes * MINUTE);
  });

  it('waits longer while nothing changes, at most 12 hours', () => {
    const intervals = [0, 1, 2, 10, 11].map((unchanged) =>
      pollIntervalSeconds('IN_TRANSIT', unchanged, 1, MIDDLE),
    );
    [3600, 5400, 8100, 43_200, 43_200].forEach((seconds, index) =>
      expect(intervals[index]).toBeCloseTo(seconds),
    );
  });

  it('spreads calls by ten percent', () => {
    expect(pollIntervalSeconds('IN_TRANSIT', 0, 1, 0)).toBeCloseTo(3240);
    expect(pollIntervalSeconds('IN_TRANSIT', 0, 1, 0.999999)).toBeCloseTo(3960, 1);
  });

  it('follows accelerated journeys, but not faster than every 10 seconds', () => {
    expect(pollIntervalSeconds('RTO_INITIATED', 0, 720, MIDDLE)).toBeCloseTo(15);
    expect(pollIntervalSeconds('OUT_FOR_DELIVERY', 0, 720, MIDDLE)).toBeCloseTo(10);
    expect(failureDelaySeconds(1, 720, MIDDLE)).toBeCloseTo(10);
  });

  it('doubles the delay after failures up to 6 hours', () => {
    const delays = [1, 2, 3, 7, 8, 50].map((count) => failureDelaySeconds(count, 1, MIDDLE));
    [300, 600, 1200, 19_200, 21_600, 21_600].forEach((seconds, index) =>
      expect(delays[index]).toBeCloseTo(seconds),
    );
  });

  describe('stops', () => {
    const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
    const next = (changes: Partial<Parameters<typeof nextPollAt>[0]>) =>
      nextPollAt(
        {
          status: 'IN_TRANSIT',
          unchangedPolls: 0,
          timeScale: 1,
          lastEventAt: NOW,
          createdAt: daysAgo(60),
          ...changes,
        },
        NOW,
        MIDDLE,
      );

    it('for finished shipments', () => {
      expect(next({ status: 'DELIVERED' })).toBeNull();
      expect(next({ status: 'RTO_DELIVERED' })).toBeNull();
      expect(next({ status: 'CANCELLED' })).toBeNull();
      expect(next({})).toEqual(new Date(NOW.getTime() + 3_600_000));
    });

    it('after 30 days of silence in journey time', () => {
      expect(next({ lastEventAt: daysAgo(30) })).not.toBeNull();
      expect(next({ lastEventAt: daysAgo(30.01) })).toBeNull();
      expect(next({ lastEventAt: daysAgo(1), timeScale: 60 })).toBeNull();
      expect(next({ lastEventAt: null })).toBeNull();
    });
  });
});
