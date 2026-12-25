import { CanonicalStatus, isTerminal } from '../common/status.js';
import type { CarrierAccountStatus, CircuitState } from '../generated/prisma/enums.js';

/** Why a shipment is or is not being polled. The first match counts. */
export function trackingStateOf(input: {
  status: CanonicalStatus;
  accountStatus: CarrierAccountStatus | undefined;
  circuit: CircuitState;
  nextPollAt: Date | null;
}) {
  if (isTerminal(input.status)) return 'COMPLETED';
  if (input.accountStatus === undefined || input.accountStatus === 'DISABLED') {
    return 'CARRIER_NOT_CONFIGURED';
  }
  if (input.accountStatus === 'AUTH_FAILED') return 'CARRIER_AUTH_FAILED';
  if (input.circuit !== 'CLOSED') return 'CARRIER_PAUSED';
  return input.nextPollAt === null ? 'STALE' : 'ACTIVE';
}
