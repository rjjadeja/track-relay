import { describe, expect, it } from '@jest/globals';
import { toWebhook } from './pusher.service.js';
import { endOf, planReports, varyOffsets } from './journey.js';
import { SCENARIOS, scenarioOf } from './scripts.js';

const START = new Date('2026-01-15T00:00:00Z');
const plan = (scenario: (typeof SCENARIOS)[number]['code'], seed = 0, timeScale = 1) => ({
  scenario,
  seed,
  startedAt: START,
  timeScale,
});
const hoursAfterStart = (time: Date) => (time.getTime() - START.getTime()) / 3_600_000;

describe('AC-24.2 journey variation', () => {
  const hours = [0, 4, 10, 20, 40, 50, 56];

  it('matches the vector for seed 42', () => {
    const offsets = varyOffsets(hours, 42).map((seconds) => Number((seconds / 3600).toFixed(4)));
    expect(offsets).toEqual([0, 4.1617, 10.0378, 21.4475, 42.8053, 51.5047, 57.5686]);
  });

  it('depends only on the seed', () => {
    expect(varyOffsets(hours, 7)).toEqual(varyOffsets(hours, 7));
    expect(varyOffsets(hours, 7)).not.toEqual(varyOffsets(hours, 8));
    expect(varyOffsets(hours, 0)).toEqual(hours.map((hour) => hour * 3600));
  });
});

describe('AC-24.1 journeys', () => {
  it.each(SCENARIOS)(
    '$code takes $journeyHours hours without variation',
    ({ code, journeyHours }) => {
      const last = planReports(plan(code)).toSorted((a, b) => +b.occurredAt - +a.occurredAt)[0]!;
      expect(hoursAfterStart(last.occurredAt)).toBe(journeyHours);
    },
  );

  it('take 5 seconds per hour at the default speed', () => {
    const end = endOf(plan('NORMAL_DELIVERY', 0, 720));
    expect(end.getTime() - START.getTime()).toBe(280_000);
  });

  it('report late and repeated scans in the order of the carrier', () => {
    const reports = planReports(plan('DUPLICATE_AND_OUT_OF_ORDER'));
    expect(reports.map(({ status, reportedAt }) => [hoursAfterStart(reportedAt), status])).toEqual([
      [0, 'Shipment information received'],
      [4, 'Shipment picked up'],
      [20, 'Departed origin hub'],
      [22, 'Arrived at origin hub'],
      [24, 'DEPARTED  ORIGIN HUB.'],
      [40, 'Reached destination hub'],
      [56, 'Delivered'],
      [57, 'Out for delivery'],
      [58, 'Delivered'],
    ]);
    expect(hoursAfterStart(endOf(plan('DUPLICATE_AND_OUT_OF_ORDER')))).toBe(58);
    expect(scenarioOf('DUPLICATE_AND_OUT_OF_ORDER').steps).toHaveLength(7);
  });

  it('are pushed with another spelling than the poll answer', () => {
    const [report] = planReports(plan('NORMAL_DELIVERY'));
    expect(toWebhook('SIMN0000000001', report!)).toEqual({
      trackingNumber: 'SIMN0000000001',
      events: [
        {
          status: 'Shipment information received',
          occurredAt: '2026-01-15T05:30:00.000+05:30',
          location: 'PUNE MH',
          note: null,
        },
      ],
    });
  });
});
