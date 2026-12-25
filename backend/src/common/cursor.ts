import { z } from 'zod';
import { sha256Hex } from './hash.js';
import { ProblemException } from './problem.js';

export type CursorKey = (string | number)[];
export type Filters = Record<string, unknown>;

export interface Page {
  limit: number;
  hasMore: boolean;
  nextCursor: string | null;
}

export interface PageResult<T> {
  data: T[];
  page: Page;
}

const cursorSchema = z.object({
  v: z.literal(1),
  k: z.array(z.union([z.string(), z.number()])),
  f: z.string(),
});

export const pageQuery = {
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(500).optional(),
};

export const dateKey = z.iso.datetime().transform((value) => new Date(value));

/** Sort key of every list that is ordered by a time and an id. */
export const timeAndId = z.tuple([dateKey, z.uuid()]);

export function encodeCursor(key: CursorKey, filters: Filters): string {
  const content = JSON.stringify({ v: 1, k: key, f: filterHash(filters) });
  return Buffer.from(content, 'utf8').toString('base64url');
}

export function decodeCursor<T>(
  cursor: string | undefined,
  filters: Filters,
  keySchema: z.ZodType<T>,
): T | undefined {
  if (cursor === undefined) return undefined;
  const parsed = cursorSchema.safeParse(
    parseJson(Buffer.from(cursor, 'base64url').toString('utf8')),
  );
  const key = keySchema.safeParse(parsed.data?.k);
  if (!parsed.success || !key.success || parsed.data.f !== filterHash(filters)) {
    throw new ProblemException(
      'invalid-cursor',
      'The cursor cannot be read or was issued for other filters.',
    );
  }
  return key.data;
}

/** Builds a page from up to `limit + 1` rows. */
export function toPage<Row, Item>(
  rows: Row[],
  limit: number,
  filters: Filters,
  keyOf: (row: Row) => CursorKey,
  items: (rows: Row[]) => Item[],
): PageResult<Item> {
  const hasMore = rows.length > limit;
  const visible = rows.slice(0, limit);
  const last = visible.at(-1);
  return {
    data: items(visible),
    page: {
      limit,
      hasMore,
      nextCursor: hasMore && last !== undefined ? encodeCursor(keyOf(last), filters) : null,
    },
  };
}

/** Prisma condition for rows after `key` in a list ordered by `field` and id, both descending. */
export function olderThan(field: string, key: [Date, string] | undefined) {
  if (!key) return {};
  const [time, id] = key;
  return { OR: [{ [field]: { lt: time } }, { [field]: time, id: { lt: id } }] };
}

function filterHash(filters: Filters): string {
  const sorted = Object.entries(filters)
    .filter(([, value]) => value !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : 1));
  return sha256Hex(JSON.stringify(sorted)).slice(0, 8);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
