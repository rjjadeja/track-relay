import type { Role } from '../api/types';

export type Action =
  | 'shipments.write'
  | 'webhooks.write'
  | 'mappings.write'
  | 'carrierAccounts.manage'
  | 'apiKeys.manage'
  | 'members.manage';

const OPERATOR_ACTIONS: ReadonlySet<Action> = new Set([
  'shipments.write',
  'webhooks.write',
  'mappings.write',
]);

/** Mirrors the permission table of the API, which stays the authority. */
export function roleCan(role: Role, action: Action): boolean {
  if (role === 'OWNER') return true;
  return role === 'OPERATOR' && OPERATOR_ACTIONS.has(action);
}
