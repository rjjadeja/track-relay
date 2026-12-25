import type {
  CanonicalStatus,
  DeliveryError,
  DeliveryStatus,
  FailureCategory,
  MappingSource,
  Role,
  Scenario,
  Shipment,
  SuggestedAction,
  TestReceiverMode,
  TrackingState,
} from '../api/types';

export const STATUS_LABEL: Record<CanonicalStatus, string> = {
  INFO_RECEIVED: 'Info received',
  PICKED_UP: 'Picked up',
  IN_TRANSIT: 'In transit',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  FAILED_ATTEMPT: 'Failed attempt',
  EXCEPTION: 'Exception',
  RTO_INITIATED: 'Returning to sender',
  RTO_DELIVERED: 'Returned to sender',
  CANCELLED: 'Cancelled',
  UNKNOWN: 'Unrecognised status',
};

export const ALL_STATUSES = Object.keys(STATUS_LABEL) as CanonicalStatus[];

export const IN_MOTION: CanonicalStatus[] = [
  'INFO_RECEIVED',
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'FAILED_ATTEMPT',
  'EXCEPTION',
  'RTO_INITIATED',
  'UNKNOWN',
];

/** UNKNOWN covers two cases: nothing has arrived yet, or a phrase nobody has mapped. */
export function statusLabel(status: CanonicalStatus, hasEvents = true): string {
  return status === 'UNKNOWN' && !hasEvents ? 'Awaiting first update' : STATUS_LABEL[status];
}

export function shipmentStatusLabel(shipment: Pick<Shipment, 'status' | 'lastEventAt'>): string {
  return statusLabel(shipment.status, shipment.lastEventAt !== null);
}

export const TRACKING_STATE: Record<TrackingState, { label: string; help: string }> = {
  ACTIVE: { label: 'Active', help: 'Updates are collected on a schedule.' },
  COMPLETED: { label: 'Finished', help: 'The journey is over, so polling has stopped.' },
  STALE: {
    label: 'Paused, no news',
    help: 'Nothing has arrived for a long time. Refresh to try again.',
  },
  CARRIER_NOT_CONFIGURED: {
    label: 'Carrier not set up',
    help: 'Add credentials for this carrier to resume tracking.',
  },
  CARRIER_AUTH_FAILED: {
    label: 'Credentials rejected',
    help: 'The carrier refused the stored credentials. Replace them to resume tracking.',
  },
  CARRIER_PAUSED: {
    label: 'Carrier unavailable',
    help: 'The carrier keeps failing, so calls are paused and tried again automatically.',
  },
};

export const FAILURE_LABEL: Record<FailureCategory, string> = {
  CUSTOMER_UNAVAILABLE: 'Customer unavailable',
  ADDRESS_ISSUE: 'Address issue',
  REFUSED: 'Refused',
  PAYMENT_NOT_READY: 'Payment not ready',
  RESCHEDULE_REQUESTED: 'Reschedule requested',
  OTHER: 'Other',
};

export const ACTION_LABEL: Record<SuggestedAction, string> = {
  CONTACT_CUSTOMER_AND_REATTEMPT: 'Contact the customer, then try again',
  CONFIRM_ADDRESS_WITH_CUSTOMER: 'Confirm the address with the customer',
  CONFIRM_INTENT_OR_RETURN: 'Ask if they still want it, or return it',
  ARRANGE_PAYMENT_AND_REATTEMPT: 'Arrange payment, then try again',
  CONFIRM_NEW_DELIVERY_DATE: 'Confirm a new delivery date',
  REVIEW_REMARK_MANUALLY: 'Read the remark and decide',
};

export const DELIVERY_LABEL: Record<DeliveryStatus, string> = {
  PENDING: 'Queued',
  IN_PROGRESS: 'Sending',
  RETRYING: 'Retrying',
  SUCCEEDED: 'Delivered',
  FAILED: 'Failed',
};

export const DELIVERY_ERROR_LABEL: Record<DeliveryError, string> = {
  TIMEOUT: 'No answer within 10 seconds',
  DNS_FAILURE: 'Host name not found',
  CONNECTION_FAILED: 'Connection failed',
  TLS_ERROR: 'Certificate problem',
  BLOCKED_ADDRESS: 'Private address blocked',
  REDIRECT_NOT_FOLLOWED: 'Redirect not followed',
  HTTP_STATUS: 'Error response',
  ENDPOINT_INACTIVE: 'Endpoint is off',
  WORKER_LOST: 'Interrupted, will retry',
};

export const MAPPING_SOURCE: Record<MappingSource, { label: string; help: string }> = {
  RULE: { label: 'Rule', help: 'Matched by a carrier rule or keyword.' },
  AI: { label: 'Model', help: 'Classified by the language model.' },
  HUMAN: { label: 'Person', help: 'Set by a member of this workspace.' },
};

export const ROLE: Record<Role, { label: string; help: string }> = {
  OWNER: { label: 'Owner', help: 'Everything, including credentials, API keys and members' },
  OPERATOR: { label: 'Operator', help: 'Works with shipments, webhooks and status mappings' },
  VIEWER: { label: 'Viewer', help: 'Reads everything except credentials, keys and members' },
};

export const RECEIVER_MODE: Record<TestReceiverMode, { label: string; help: string }> = {
  OK: { label: 'Accept', help: 'Answers 200 every time.' },
  FAIL: { label: 'Fail', help: 'Answers 500 every time, so deliveries are retried.' },
  TIMEOUT: { label: 'Time out', help: 'Waits 15 seconds, longer than the sender does.' },
  FLAKY: { label: 'Flaky', help: 'Answers 500 twice for each event, then 200.' },
};

/** Status sequence of each simulator script, for the preview line. */
export const SCENARIO_STATUSES: Record<Scenario, CanonicalStatus[]> = {
  NORMAL_DELIVERY: ['INFO_RECEIVED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED'],
  DELAYED_IN_TRANSIT: [
    'INFO_RECEIVED',
    'PICKED_UP',
    'IN_TRANSIT',
    'EXCEPTION',
    'IN_TRANSIT',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
  ],
  TWO_FAILED_ATTEMPTS_THEN_RTO: [
    'INFO_RECEIVED',
    'PICKED_UP',
    'IN_TRANSIT',
    'OUT_FOR_DELIVERY',
    'FAILED_ATTEMPT',
    'OUT_FOR_DELIVERY',
    'FAILED_ATTEMPT',
    'RTO_INITIATED',
    'RTO_DELIVERED',
  ],
  STUCK_NO_UPDATES: ['INFO_RECEIVED', 'PICKED_UP', 'IN_TRANSIT'],
  DUPLICATE_AND_OUT_OF_ORDER: [
    'INFO_RECEIVED',
    'PICKED_UP',
    'IN_TRANSIT',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
  ],
};
