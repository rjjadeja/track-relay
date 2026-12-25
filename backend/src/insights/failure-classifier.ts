import type { FailureCategory } from '../generated/prisma/enums.js';
import { normText } from '../normalisation/text.js';

/** Tested in this order. The first match wins. */
const RULES: [FailureCategory, RegExp][] = [
  ['REFUSED', /\bREFUS(ED|AL)\b|\bREJECTED\b|\bNOT ACCEPTED\b|\bDOES NOT WANT\b/],
  [
    'PAYMENT_NOT_READY',
    /\b(COD|CASH|PAYMENT|AMOUNT)\b.*\bNOT (READY|AVAILABLE|ARRANGED)\b|\bNO CASH\b/,
  ],
  [
    'RESCHEDULE_REQUESTED',
    /\bRESCHEDULED?\b|\b(FUTURE|LATER|ANOTHER) (DELIVERY|DATE|DAY|TIME)\b|\bDELIVER (LATER|TOMORROW)\b/,
  ],
  ['ADDRESS_ISSUE', /\bADDRESS\b|\bLANDMARK\b|\b(WRONG|INCORRECT) (PIN ?CODE|LOCATION)\b/],
  [
    'CUSTOMER_UNAVAILABLE',
    /\bNOT (AVAILABLE|REACHABLE|AT HOME|ANSWERING|RESPONDING)\b|\bUNAVAILABLE\b|\bUNREACHABLE\b|\b(DOOR|HOUSE|PREMISES) (LOCKED|CLOSED)\b|\bNO (ANSWER|RESPONSE)\b|\bDID NOT (ANSWER|RESPOND|PICK)\b/,
  ],
];

export const SUGGESTED_ACTIONS: Record<FailureCategory, string> = {
  CUSTOMER_UNAVAILABLE: 'CONTACT_CUSTOMER_AND_REATTEMPT',
  ADDRESS_ISSUE: 'CONFIRM_ADDRESS_WITH_CUSTOMER',
  REFUSED: 'CONFIRM_INTENT_OR_RETURN',
  PAYMENT_NOT_READY: 'ARRANGE_PAYMENT_AND_REATTEMPT',
  RESCHEDULE_REQUESTED: 'CONFIRM_NEW_DELIVERY_DATE',
  OTHER: 'REVIEW_REMARK_MANUALLY',
};

const REASONS: Record<FailureCategory, string> = {
  CUSTOMER_UNAVAILABLE: 'the customer was not available',
  ADDRESS_ISSUE: 'the address was not clear',
  REFUSED: 'the parcel was refused',
  PAYMENT_NOT_READY: 'the payment was not ready',
  RESCHEDULE_REQUESTED: 'the customer asked for another date',
  OTHER: 'the reason is not clear',
};

export function matchFailureRule(text: string): FailureCategory | undefined {
  const phrase = normText(text);
  return RULES.find(([, pattern]) => pattern.test(phrase))?.[0];
}

export function explainFailure(category: FailureCategory, attemptNumber: number): string {
  return `Delivery attempt ${attemptNumber} failed because ${REASONS[category]}.`;
}

/** Classifies a remark by rules. Only a remark without a match waits for the language model. */
export function classifyFailure(remark: string | null, rawStatus: string) {
  const category = matchFailureRule(remark ?? rawStatus);
  return { category: category ?? 'OTHER', waitsForModel: !category && remark !== null } as const;
}
