import type { CanonicalStatus } from '../common/status.js';
import type { SimulatorScenario } from '../generated/prisma/enums.js';

/** One step of a journey. Hours are journey time since its start. */
export interface ScriptStep {
  hour: number;
  status: string;
  location: string | null;
  note?: string;
  /** Hours between the event and the first report of it. */
  reportDelay?: number;
  /** A second report of the same event with other spelling. */
  repeat?: { reportDelay: number; status?: string; withoutLocation?: boolean; inUtc?: boolean };
}

export interface Scenario {
  code: SimulatorScenario;
  letter: string;
  name: string;
  description: string;
  finalStatus: CanonicalStatus;
  journeyHours: number;
  steps: ScriptStep[];
}

const PUNE = 'Pune, MH';
const PUNE_HUB = 'Pune Hub, MH';
const NAGPUR_HUB = 'Nagpur Hub, MH';
const BENGALURU = 'Bengaluru, KA';
const BENGALURU_HUB = 'Bengaluru Hub, KA';

const FIRST_STEPS: ScriptStep[] = [
  { hour: 0, status: 'Shipment information received', location: PUNE },
  { hour: 4, status: 'Shipment picked up', location: PUNE },
  { hour: 10, status: 'Arrived at origin hub', location: PUNE_HUB },
  { hour: 20, status: 'Departed origin hub', location: PUNE_HUB },
];
const REACHED_DESTINATION: ScriptStep = {
  hour: 40,
  status: 'Reached destination hub',
  location: BENGALURU_HUB,
};

export const SCENARIOS: Scenario[] = [
  {
    code: 'NORMAL_DELIVERY',
    letter: 'N',
    name: 'Normal delivery',
    description: 'Seven steps from booking to delivery.',
    finalStatus: 'DELIVERED',
    journeyHours: 56,
    steps: [
      ...FIRST_STEPS,
      REACHED_DESTINATION,
      { hour: 50, status: 'Out for delivery', location: BENGALURU },
      { hour: 56, status: 'Delivered', location: BENGALURU },
    ],
  },
  {
    code: 'DELAYED_IN_TRANSIT',
    letter: 'D',
    name: 'Delayed in transit',
    description: 'Weather holds the parcel, and one scan has a text that no rule knows.',
    finalStatus: 'DELIVERED',
    journeyHours: 100,
    steps: [
      ...FIRST_STEPS,
      { hour: 30, status: 'Held at hub due to weather delay', location: NAGPUR_HUB },
      { hour: 66, status: 'Load shifted to alternate linehaul', location: NAGPUR_HUB },
      { ...REACHED_DESTINATION, hour: 84 },
      { hour: 94, status: 'Out for delivery', location: BENGALURU },
      { hour: 100, status: 'Delivered', location: BENGALURU },
    ],
  },
  {
    code: 'TWO_FAILED_ATTEMPTS_THEN_RTO',
    letter: 'R',
    name: 'Two failed attempts, then return',
    description: 'Two delivery attempts fail and the parcel goes back to the sender.',
    finalStatus: 'RTO_DELIVERED',
    journeyHours: 126,
    steps: [
      ...FIRST_STEPS,
      REACHED_DESTINATION,
      { hour: 50, status: 'Out for delivery', location: BENGALURU },
      {
        hour: 56,
        status: 'Delivery attempted',
        note: 'Customer did not answer the phone, door locked',
        location: BENGALURU,
      },
      { hour: 74, status: 'Out for delivery', location: BENGALURU },
      {
        hour: 80,
        status: 'Undelivered',
        note: 'Address incomplete, landmark needed',
        location: BENGALURU,
      },
      { hour: 86, status: 'Return to origin initiated', location: BENGALURU_HUB },
      { hour: 100, status: 'Return shipment in transit', location: BENGALURU_HUB },
      { hour: 126, status: 'Return delivered to sender', location: PUNE },
    ],
  },
  {
    code: 'STUCK_NO_UPDATES',
    letter: 'S',
    name: 'Stuck without updates',
    description: 'The parcel leaves the first hub and is never scanned again.',
    finalStatus: 'IN_TRANSIT',
    journeyHours: 20,
    steps: FIRST_STEPS,
  },
  {
    code: 'DUPLICATE_AND_OUT_OF_ORDER',
    letter: 'X',
    name: 'Duplicate and late events',
    description: 'A normal delivery whose carrier repeats some scans and reports others late.',
    finalStatus: 'DELIVERED',
    journeyHours: 56,
    steps: [
      FIRST_STEPS[0]!,
      FIRST_STEPS[1]!,
      { ...FIRST_STEPS[2]!, reportDelay: 12 },
      {
        ...FIRST_STEPS[3]!,
        repeat: { reportDelay: 4, status: 'DEPARTED  ORIGIN HUB.', inUtc: true },
      },
      REACHED_DESTINATION,
      { hour: 50, status: 'Out for delivery', location: BENGALURU, reportDelay: 7 },
      {
        hour: 56,
        status: 'Delivered',
        location: BENGALURU,
        repeat: { reportDelay: 2, withoutLocation: true },
      },
    ],
  },
];

export function scenarioOf(code: SimulatorScenario): Scenario {
  return SCENARIOS.find((scenario) => scenario.code === code)!;
}
