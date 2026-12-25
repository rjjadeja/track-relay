import type { Prisma } from '../generated/prisma/client.js';

const REMOVED = '[removed]';

const PERSONAL_FIELDS = new Set([
  'consigneename',
  'customername',
  'deliveredto',
  'receivedby',
  'recievedby',
  'name',
  'phone',
  'mobile',
  'telephone1',
  'telephone2',
  'email',
  'address',
  'address1',
  'address2',
  'address3',
  'consignee',
  'ridername',
  'riderphone',
]);

/** Replaces personal fields at any depth, so that they are never stored. */
export function removePersonalFields(value: unknown): Prisma.InputJsonValue {
  return clean(value) as Prisma.InputJsonValue;
}

function clean(value: unknown): unknown {
  // PostgreSQL cannot store the NUL character in jsonb.
  if (typeof value === 'string') return value.replaceAll('\u0000', '');
  if (Array.isArray(value)) return value.map(clean);
  if (value instanceof Date) return value.toISOString();
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key.replaceAll('\u0000', ''),
      isPersonal(key) && item !== null ? REMOVED : clean(item),
    ]),
  );
}

function isPersonal(key: string): boolean {
  return PERSONAL_FIELDS.has(key.toLowerCase().replace(/[_-]/g, ''));
}
