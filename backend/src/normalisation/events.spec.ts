import { describe, expect, it } from '@jest/globals';
import { eventHash, findDuplicate, prepareEvents } from './events.js';
import { cut, normLocation, normText, phraseKey } from './text.js';

const NOW = new Date('2026-01-16T00:00:00Z');
const CONTEXT = {
  carrierCode: 'simulator',
  trackingNumber: 'SIMN0000000042',
  precision: 'second',
  now: NOW,
} as const;
const prepareOne = (rawStatus: string, time: string, location?: string) =>
  prepareEvents([{ rawStatus, eventTime: new Date(time), location }], CONTEXT).prepared[0]!;

describe('AC-14.3 event identity', () => {
  const poll = prepareOne('Arrived at origin hub', '2026-01-15T10:30:05.250Z', 'Pune Hub, MH');
  const webhook = prepareOne('ARRIVED  AT ORIGIN HUB.', '2026-01-15T16:00:05+05:30', 'PUNE HUB MH');

  it('matches the test vector for both spellings', () => {
    const expected = 'cc7c6d9fe80a46ea84b77ba16e93b743aab419ac4a35220af32551612d177686';
    expect(poll.eventHash).toBe(expected);
    expect(webhook.eventHash).toBe(expected);
  });

  it('changes with every part', () => {
    const base = {
      carrierCode: 'a',
      trackingNumber: 'b',
      rawStatusNorm: 'c',
      dedupeTime: NOW,
      locationNorm: 'd',
    };
    const variants = [
      base,
      { ...base, carrierCode: 'x' },
      { ...base, trackingNumber: 'x' },
      { ...base, rawStatusNorm: 'x' },
      { ...base, dedupeTime: new Date(0) },
      { ...base, locationNorm: 'x' },
    ];
    expect(new Set(variants.map(eventHash)).size).toBe(variants.length);
  });

  it('cuts the time to the minute for carriers with that precision', () => {
    const { prepared } = prepareEvents(
      [{ rawStatus: 'Moved', eventTime: new Date('2026-01-15T10:30:59.999Z') }],
      { ...CONTEXT, precision: 'minute' },
    );
    expect(prepared[0]!.dedupeTime).toEqual(new Date('2026-01-15T10:30:00Z'));
  });

  it('AC-14.2 treats a missing location as a repeat but another location as a new event', () => {
    const without = prepareOne('Arrived at origin hub', '2026-01-15T10:30:05Z');
    const elsewhere = prepareOne('Arrived at origin hub', '2026-01-15T10:30:05Z', 'Nagpur');
    const later = prepareOne('Arrived at origin hub', '2026-01-15T10:30:06Z', 'Pune Hub, MH');
    expect(findDuplicate([poll], webhook)).toBe(poll);
    expect(findDuplicate([poll], without)).toBe(poll);
    expect(findDuplicate([without], poll)).toBe(without);
    expect(findDuplicate([poll], elsewhere)).toBeUndefined();
    expect(findDuplicate([poll], later)).toBeUndefined();
  });
});

describe('preparing events', () => {
  it('sorts by time and skips what cannot be used', () => {
    const event = (rawStatus: string, eventTime: Date) => ({ rawStatus, eventTime });
    const { prepared, skipped } = prepareEvents(
      [
        event('second', new Date('2026-01-15T12:00:00Z')),
        event('first', new Date('2026-01-15T11:00:00Z')),
        event('unreadable', new Date('soon')),
        event('ancient', new Date('1999-12-31T23:59:59Z')),
        event('future', new Date(NOW.getTime() + 15 * 60_000 + 1)),
        event('slightly early clock', new Date(NOW.getTime() + 15 * 60_000)),
        event(' -- ', NOW),
      ],
      CONTEXT,
    );
    expect(prepared.map(({ rawStatus }) => rawStatus)).toEqual([
      'first',
      'second',
      'slightly early clock',
    ]);
    expect(skipped).toHaveLength(4);
  });

  it('keeps readable text and drops placeholders', () => {
    const event = prepareOne('  In transit\u0000 ', '2026-01-15T10:00:00Z', 'N/A');
    expect(event).toMatchObject({ rawStatus: 'In transit', location: null, locationNorm: '' });
    expect(event.remark).toBeNull();
  });
});

describe('text', () => {
  it('ignores case, punctuation and width', () => {
    expect(normText('  Ｏut—for  delivery!! ')).toBe('OUT FOR DELIVERY');
    expect(normText('पार्सल मिला')).not.toBe('');
    expect(normLocation('n/a')).toBe('');
    expect(normLocation(null)).toBe('');
    expect(normLocation('Pune, MH')).toBe('PUNE MH');
  });

  it('replaces long numbers in phrases', () => {
    expect(phraseKey('Bagged in bag 884512 at gate 12')).toBe('BAGGED IN BAG # AT GATE 12');
  });

  it('cuts between characters', () => {
    expect(cut('a😀b', 2)).toBe('a😀');
    expect(cut('short', 10)).toBe('short');
  });
});
