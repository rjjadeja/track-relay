import { CarrierAdapter, CarrierError, CarrierMeta } from '../adapter.js';

/** A carrier without usable public documentation. It is listed but always "not configured". */
export function stubAdapter(options: {
  code: string;
  name: string;
  documentationUrl: string | null;
  detect: (trackingNumber: string) => number;
}): CarrierAdapter {
  const meta: CarrierMeta = {
    name: options.name,
    hookSlug: options.code,
    availability: 'STUB',
    documentationUrl: options.documentationUrl,
    credentialFields: [],
    webhookSecretField: null,
    rateLimit: { scope: 'CARRIER', capacity: 1, refillPerSecond: 1 },
    eventTimePrecision: 'second',
    statusRules: {},
  };
  return {
    code: options.code,
    capabilities: { polling: false, webhooks: false, batchSize: 1 },
    meta,
    detect: options.detect,
    track: () =>
      Promise.reject(new CarrierError('NOT_CONFIGURED', `${options.name} is not configured.`)),
  };
}
