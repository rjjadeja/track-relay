import { describe, expect, it } from '@jest/globals';
import { SCENARIOS } from '../simulator/scripts.js';
import { matchKeywordRule } from './keyword-rules.js';
import { phraseKey } from './text.js';

describe('AC-15.1 keyword rules', () => {
  it.each([
    ['RTO Undelivered', 'K02', 'RTO_INITIATED'],
    ['Shipment not delivered', 'K06', 'FAILED_ATTEMPT'],
    ['Will be delivered tomorrow', 'K08', null],
    ['Return delivered to sender', 'K01', 'RTO_DELIVERED'],
    ['Delivery delayed', 'K10', 'EXCEPTION'],
    ['Pickup failed', 'K04', 'EXCEPTION'],
    ['Reached Bengaluru', 'none', null],
    ['Shipment cancelled by seller', 'K03', 'CANCELLED'],
    ['Out for pickup', 'K05', 'INFO_RECEIVED'],
    ['Out for delivery', 'K07', 'OUT_FOR_DELIVERY'],
    ['Delivered', 'K09', 'DELIVERED'],
    ['Shipment picked up', 'K11', 'PICKED_UP'],
    ['Arrived at origin hub', 'K12', 'IN_TRANSIT'],
    ['Manifested', 'K13', 'INFO_RECEIVED'],
  ])('reads "%s" with %s', (phrase, id, status) => {
    expect(matchKeywordRule(phraseKey(phrase))).toEqual({ id, status });
  });

  it('knows every phrase of the simulator except the one for the model', () => {
    const phrases = new Set(SCENARIOS.flatMap(({ steps }) => steps.map((step) => step.status)));
    const unknown = [...phrases].filter(
      (phrase) => matchKeywordRule(phraseKey(phrase)).status === null,
    );
    expect(unknown).toEqual(['Load shifted to alternate linehaul']);
  });
});
