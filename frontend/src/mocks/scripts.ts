import type {
  CanonicalStatus,
  FailureCategory,
  Scenario,
  ScenarioInfo,
  SuggestedAction,
} from '../api/types';

/** The simulator scripts of the API, so that mocked journeys look like the real ones. */
export interface Step {
  hour: number;
  raw: string;
  location: string;
  remark?: string;
  /** When the carrier first reports the step, if later than it happened. */
  seenHour?: number;
}

const START: Step[] = [
  { hour: 0, raw: 'Shipment information received', location: 'Pune, MH' },
  { hour: 4, raw: 'Shipment picked up', location: 'Pune, MH' },
  { hour: 10, raw: 'Arrived at origin hub', location: 'Pune Hub, MH' },
  { hour: 20, raw: 'Departed origin hub', location: 'Pune Hub, MH' },
];
const REACHED: Step = { hour: 40, raw: 'Reached destination hub', location: 'Bengaluru Hub, KA' };

export const SCRIPTS: Record<Scenario, Step[]> = {
  NORMAL_DELIVERY: [
    ...START,
    REACHED,
    { hour: 50, raw: 'Out for delivery', location: 'Bengaluru, KA' },
    { hour: 56, raw: 'Delivered', location: 'Bengaluru, KA' },
  ],
  DELAYED_IN_TRANSIT: [
    ...START,
    { hour: 30, raw: 'Held at hub due to weather delay', location: 'Nagpur Hub, MH' },
    { hour: 66, raw: 'Load shifted to alternate linehaul', location: 'Nagpur Hub, MH' },
    { ...REACHED, hour: 84 },
    { hour: 94, raw: 'Out for delivery', location: 'Bengaluru, KA' },
    { hour: 100, raw: 'Delivered', location: 'Bengaluru, KA' },
  ],
  TWO_FAILED_ATTEMPTS_THEN_RTO: [
    ...START,
    REACHED,
    { hour: 50, raw: 'Out for delivery', location: 'Bengaluru, KA' },
    {
      hour: 56,
      raw: 'Delivery attempted',
      location: 'Bengaluru, KA',
      remark: 'Customer did not answer the phone, door locked',
    },
    { hour: 74, raw: 'Out for delivery', location: 'Bengaluru, KA' },
    {
      hour: 80,
      raw: 'Undelivered',
      location: 'Bengaluru, KA',
      remark: 'Address incomplete, landmark needed',
    },
    { hour: 86, raw: 'Return to origin initiated', location: 'Bengaluru Hub, KA' },
    { hour: 100, raw: 'Return shipment in transit', location: 'Bengaluru Hub, KA' },
    { hour: 126, raw: 'Return delivered to sender', location: 'Pune, MH' },
  ],
  STUCK_NO_UPDATES: START,
  DUPLICATE_AND_OUT_OF_ORDER: [
    ...START.slice(0, 2),
    { hour: 10, raw: 'Arrived at origin hub', location: 'Pune Hub, MH', seenHour: 22 },
    { hour: 20, raw: 'Departed origin hub', location: 'Pune Hub, MH' },
    REACHED,
    { hour: 50, raw: 'Out for delivery', location: 'Bengaluru, KA', seenHour: 57 },
    { hour: 56, raw: 'Delivered', location: 'Bengaluru, KA' },
  ],
};

export const PHRASES: Record<string, CanonicalStatus> = {
  'Shipment information received': 'INFO_RECEIVED',
  'Shipment picked up': 'PICKED_UP',
  'Arrived at origin hub': 'IN_TRANSIT',
  'Departed origin hub': 'IN_TRANSIT',
  'Reached destination hub': 'IN_TRANSIT',
  'Out for delivery': 'OUT_FOR_DELIVERY',
  Delivered: 'DELIVERED',
  'Held at hub due to weather delay': 'EXCEPTION',
  'Load shifted to alternate linehaul': 'UNKNOWN',
  'Delivery attempted': 'FAILED_ATTEMPT',
  Undelivered: 'FAILED_ATTEMPT',
  'Return to origin initiated': 'RTO_INITIATED',
  'Return shipment in transit': 'RTO_INITIATED',
  'Return delivered to sender': 'RTO_DELIVERED',
};

export function classify(remark: string | undefined): [FailureCategory, SuggestedAction] {
  if (remark?.includes('Address')) return ['ADDRESS_ISSUE', 'CONFIRM_ADDRESS_WITH_CUSTOMER'];
  if (remark?.includes('did not answer')) {
    return ['CUSTOMER_UNAVAILABLE', 'CONTACT_CUSTOMER_AND_REATTEMPT'];
  }
  return ['OTHER', 'REVIEW_REMARK_MANUALLY'];
}

export const SCENARIOS: ScenarioInfo[] = [
  {
    code: 'NORMAL_DELIVERY',
    name: 'Normal delivery',
    description: 'Picked up, moved between two hubs and delivered at the first attempt.',
    journeyHours: 56,
    finalStatus: 'DELIVERED',
  },
  {
    code: 'DELAYED_IN_TRANSIT',
    name: 'Delayed in transit',
    description: 'Held at a hub, with one phrase that no rule recognises, then delivered.',
    journeyHours: 100,
    finalStatus: 'DELIVERED',
  },
  {
    code: 'TWO_FAILED_ATTEMPTS_THEN_RTO',
    name: 'Two failed attempts, then return',
    description: 'Nobody is home, then the address is incomplete, so it goes back.',
    journeyHours: 126,
    finalStatus: 'RTO_DELIVERED',
  },
  {
    code: 'STUCK_NO_UPDATES',
    name: 'Stuck without updates',
    description: 'Leaves the first hub and is never heard of again.',
    journeyHours: 20,
    finalStatus: 'IN_TRANSIT',
  },
  {
    code: 'DUPLICATE_AND_OUT_OF_ORDER',
    name: 'Repeated and late events',
    description: 'Events arrive twice and in the wrong order. The status stays right.',
    journeyHours: 56,
    finalStatus: 'DELIVERED',
  },
];

const LETTER: Record<Scenario, string> = {
  NORMAL_DELIVERY: 'N',
  DELAYED_IN_TRANSIT: 'D',
  TWO_FAILED_ATTEMPTS_THEN_RTO: 'R',
  STUCK_NO_UPDATES: 'S',
  DUPLICATE_AND_OUT_OF_ORDER: 'X',
};

export const trackingNumberFor = (scenario: Scenario, serial: number): string =>
  `SIM${LETTER[scenario]}${String((serial * 7_368_787 + 1_204_417) % 10_000_000_000).padStart(10, '0')}`;

/** Small seeded generator, the same family the simulator uses. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}
