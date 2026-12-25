import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { MockDb } from './db';
import { createHandlers } from './handlers';
import { server } from '../test/server';

/** Keeps the mocks honest: every mocked read has to match the schema of the API contract. */
const contract = parse(
  readFileSync(resolve(process.cwd(), '../docs/api/openapi.yaml'), 'utf8'),
) as object;
const db = new MockDb();
const shipment = db.journeys.at(-1)?.id ?? '';
const publicId = db.journeys.at(-1)?.publicId ?? '';

const READS: [string, string][] = [
  ['/me', 'Me'],
  ['/users', 'UserList'],
  ['/api-keys', 'ApiKeyList'],
  ['/carriers', 'CarrierList'],
  ['/carrier-accounts', 'CarrierAccountList'],
  ['/shipments?limit=100', 'ShipmentList'],
  [`/shipments/${shipment}`, 'ShipmentDetail'],
  [`/shipments/${shipment}/events`, 'TrackingEventList'],
  ['/status-mappings', 'StatusMappingList'],
  ['/webhook-endpoints', 'WebhookEndpointList'],
  ['/webhook-deliveries?limit=100', 'WebhookDeliveryList'],
  ['/test-receiver', 'TestReceiver'],
  ['/test-receiver/messages', 'TestReceiverMessageList'],
  ['/insights/summary', 'Summary'],
  ['/insights/stuck', 'ShipmentInsightList'],
  ['/insights/failed-deliveries', 'ShipmentInsightList'],
  ['/insights/carrier-performance?periodDays=90', 'CarrierPerformanceReport'],
  ['/public/config', 'PublicConfig'],
  [`/public/track/${publicId}`, 'PublicTracking'],
  ['/shipments/unknown', 'Problem'],
];

describe('mocked API', () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });

  beforeAll(() => {
    formats.default(ajv);
    ajv.addSchema(contract, 'contract');
  });

  it.each(READS)('%s matches %s', async (path, schema) => {
    server.use(...createHandlers(db));
    const response = await fetch(`http://api.test/api/v1${path}`);
    const validate = ajv.compile({ $ref: `contract#/components/schemas/${schema}` });
    validate(await response.json());
    expect(validate.errors).toBeNull();
  });
});
