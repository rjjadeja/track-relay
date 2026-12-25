import type { CanonicalStatus } from '../generated/prisma/enums.js';

export type { CanonicalStatus };

export const CANONICAL_STATUSES = [
  'INFO_RECEIVED',
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'FAILED_ATTEMPT',
  'EXCEPTION',
  'RTO_INITIATED',
  'RTO_DELIVERED',
  'CANCELLED',
  'UNKNOWN',
] as const satisfies CanonicalStatus[];

export const TERMINAL_STATUSES: CanonicalStatus[] = ['DELIVERED', 'RTO_DELIVERED', 'CANCELLED'];

export function isTerminal(status: CanonicalStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}
