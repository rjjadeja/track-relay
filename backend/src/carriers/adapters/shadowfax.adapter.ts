import type { AdapterFactory } from '../adapter.js';
import { stubAdapter } from './stub.adapter.js';

export const shadowfax: AdapterFactory = () =>
  stubAdapter({
    code: 'shadowfax',
    name: 'Shadowfax',
    documentationUrl: null,
    detect: () => 0,
  });
