import type { AdapterFactory } from '../adapter.js';
import { stubAdapter } from './stub.adapter.js';

export const bluedart: AdapterFactory = () =>
  stubAdapter({
    code: 'bluedart',
    name: 'Blue Dart',
    documentationUrl: 'https://developer.dhl.com/api-reference/bd-tracking-shipment',
    detect: (trackingNumber) => (/^\d{11}$/.test(trackingNumber) ? 0.5 : 0),
  });
