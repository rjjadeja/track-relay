import { describe, expect, it } from '@jest/globals';
import { decodeCursor, encodeCursor, timeAndId, toPage } from './cursor.js';
import { newId } from './ids.js';

const TIME = '2026-01-15T10:30:05.250Z';

describe('AC-26.2 cursors', () => {
  const id = newId();
  const cursor = encodeCursor([TIME, id], { status: 'DELIVERED' });

  it('gives back the key', () => {
    expect(decodeCursor(cursor, { status: 'DELIVERED' }, timeAndId)).toEqual([new Date(TIME), id]);
    expect(decodeCursor(undefined, {}, timeAndId)).toBeUndefined();
  });

  it('ignores the order of filters and filters without a value', () => {
    const first = encodeCursor([1], { a: 1, b: 2, c: undefined });
    expect(first).toBe(encodeCursor([1], { b: 2, a: 1 }));
  });

  it.each([
    ['other filters', cursor],
    ['no base64', '%%%'],
    ['no JSON', Buffer.from('text').toString('base64url')],
    ['another key', encodeCursor(['yesterday', id], {})],
  ])('rejects a cursor with %s', (_name, value) => {
    expect(() => decodeCursor(value, {}, timeAndId)).toThrow(
      expect.objectContaining({ code: 'invalid-cursor', status: 400 }),
    );
  });

  it('knows from one extra row that there is more', () => {
    const page = (rows: number[]) =>
      toPage(
        rows,
        2,
        {},
        (row) => [row],
        (visible) => visible,
      );
    expect(page([1, 2, 3])).toEqual({
      data: [1, 2],
      page: { limit: 2, hasMore: true, nextCursor: encodeCursor([2], {}) },
    });
    expect(page([1, 2]).page).toEqual({ limit: 2, hasMore: false, nextCursor: null });
    expect(page([]).data).toEqual([]);
  });
});
