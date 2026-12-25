import type { CanonicalStatus } from '../common/status.js';

interface KeywordRule {
  id: string;
  /** `null` ends the search without a status. */
  status: CanonicalStatus | null;
  pattern: RegExp;
}

/** Tested in this order against the phrase key. The first match wins. */
const KEYWORD_RULES: KeywordRule[] = [
  {
    id: 'K01',
    status: 'RTO_DELIVERED',
    pattern:
      /\b(RTO|RETURN|RETURNED)\b.*\bDELIVERED\b(?<!NOT DELIVERED)|\bRETURNED TO (THE )?(ORIGIN|SENDER|SHIPPER|SELLER)\b|\bDELIVERED (BACK )?TO (THE )?(ORIGIN|SENDER|SHIPPER|SELLER)\b/,
  },
  {
    id: 'K02',
    status: 'RTO_INITIATED',
    pattern: /\bRTO\b|\bRETURN(ED|ING)? (TO|SHIPMENT|INITIATED|REQUESTED|IN TRANSIT)\b/,
  },
  { id: 'K03', status: 'CANCELLED', pattern: /\bCANCEL(L?ED|LATION)?\b/ },
  {
    id: 'K04',
    status: 'EXCEPTION',
    pattern: /\bPICK ?UP (FAILED|EXCEPTION|ERROR|CANCELL?ED)\b|\bNOT PICKED( UP)?\b/,
  },
  {
    id: 'K05',
    status: 'INFO_RECEIVED',
    pattern:
      /\bOUT FOR PICK ?UP\b|\bPICK ?UP (SCHEDULED|GENERATED|QUEUED|BOOKED|PENDING|REQUESTED|RESCHEDULED|ASSIGNED)\b|\bAWAITING PICK ?UP\b/,
  },
  {
    id: 'K06',
    status: 'FAILED_ATTEMPT',
    pattern:
      /\bUNDELIVERED\b|\bNOT DELIVERED\b|\b(DELIVERY|ATTEMPT) (ATTEMPTED|FAILED|UNSUCCESSFUL)\b|\bFAILED (DELIVERY|ATTEMPT)\b|\b(CUSTOMER|CONSIGNEE|RECIPIENT) (NOT AVAILABLE|UNAVAILABLE|REFUSED)\b|\bDOOR LOCKED\b/,
  },
  {
    id: 'K07',
    status: 'OUT_FOR_DELIVERY',
    pattern: /\bOUT FOR DELIVERY\b|\bOFD\b|\bWITH DELIVERY (AGENT|COURIER|EXECUTIVE)\b/,
  },
  {
    // A promise must not be read as a delivery.
    id: 'K08',
    status: null,
    pattern: /\b(TO|WILL|WOULD|CAN|CANNOT|SHALL) BE DELIVERED\b|\bPARTIAL(LY)? DELIVERED\b/,
  },
  { id: 'K09', status: 'DELIVERED', pattern: /\bDELIVERED\b/ },
  {
    id: 'K10',
    status: 'EXCEPTION',
    pattern:
      /\b(LOST|DAMAGED?|DESTROYED|MISROUTED|UNTRACEABLE|DELAY(ED)?|ON HOLD|HELD|SEIZED|EXCEPTION)\b/,
  },
  {
    id: 'K11',
    status: 'PICKED_UP',
    pattern:
      /\bPICKED UP\b|\bPICK ?UP (COMPLETE|COMPLETED|DONE|SUCCESSFUL)\b|\bCOLLECTED FROM (SENDER|SHIPPER|SELLER)\b/,
  },
  {
    id: 'K12',
    status: 'IN_TRANSIT',
    pattern:
      /\bIN TRANSIT\b|\b(ARRIVED|RECEIVED|REACHED|DEPARTED|DISPATCHED|LEFT)\b.*\b(HUB|FACILITY|CENTER|CENTRE|WAREHOUSE|GATEWAY)\b|\bSHIPPED\b/,
  },
  {
    id: 'K13',
    status: 'INFO_RECEIVED',
    pattern:
      /\bINFORMATION RECEIVED\b|\bMANIFEST(ED)?\b|\bLABEL (CREATED|GENERATED|PRINTED)\b|\b(ORDER|SHIPMENT) (CREATED|BOOKED|PLACED)\b|\bAWB ASSIGNED\b/,
  },
];

export function matchKeywordRule(phrase: string): { id: string; status: CanonicalStatus | null } {
  const rule = KEYWORD_RULES.find((candidate) => candidate.pattern.test(phrase));
  return { id: rule?.id ?? 'none', status: rule?.status ?? null };
}
