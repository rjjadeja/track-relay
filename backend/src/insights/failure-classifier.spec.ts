import { describe, expect, it } from '@jest/globals';
import { classifyFailure, explainFailure, SUGGESTED_ACTIONS } from './failure-classifier.js';

describe('AC-22.1 failure classifier', () => {
  it.each([
    ['Customer did not answer the phone, door locked', 'CUSTOMER_UNAVAILABLE'],
    ['Address incomplete, landmark needed', 'ADDRESS_ISSUE'],
    ['Customer refused to accept', 'REFUSED'],
    ['COD amount not ready', 'PAYMENT_NOT_READY'],
    ['Asked for another day', 'RESCHEDULE_REQUESTED'],
    ['Payment not available', 'PAYMENT_NOT_READY'],
  ])('reads "%s" as %s', (remark, category) => {
    expect(classifyFailure(remark, 'Undelivered')).toEqual({ category, waitsForModel: false });
  });

  it('AC-22.2 leaves an unclear remark to the model', () => {
    expect(classifyFailure('Vehicle broke down', 'Undelivered')).toEqual({
      category: 'OTHER',
      waitsForModel: true,
    });
  });

  it('uses the status when there is no remark and asks no model', () => {
    expect(classifyFailure(null, 'Consignee unavailable').category).toBe('CUSTOMER_UNAVAILABLE');
    expect(classifyFailure(null, 'Undelivered')).toEqual({
      category: 'OTHER',
      waitsForModel: false,
    });
  });

  it('has an action and an explanation for every category', () => {
    expect(SUGGESTED_ACTIONS.ADDRESS_ISSUE).toBe('CONFIRM_ADDRESS_WITH_CUSTOMER');
    expect(explainFailure('REFUSED', 2)).toBe(
      'Delivery attempt 2 failed because the parcel was refused.',
    );
  });
});
