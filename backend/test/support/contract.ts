import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

export interface Operation {
  operationId: string;
  method: string;
  path: string;
  'x-minimum-role'?: string;
  'x-api-key-scope'?: string;
  responses: Record<string, { $ref?: string }>;
}

interface Contract {
  paths: Record<string, Record<string, Omit<Operation, 'method' | 'path'>>>;
}

const FILE = join(import.meta.dirname, '../../../docs/api/openapi.yaml');
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const contract = parse(readFileSync(FILE, 'utf8')) as Contract;

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats.default(ajv);
ajv.addSchema(contract, 'contract');

export const OPERATIONS: Operation[] = Object.entries(contract.paths).flatMap(([path, item]) =>
  Object.entries(item)
    .filter(([method]) => METHODS.includes(method))
    .map(([method, operation]) => ({ ...operation, method, path })),
);

const PATTERNS = OPERATIONS.map((operation) => ({
  operation,
  pattern: new RegExp(`^(/api/v1)?${operation.path.replace(/\{[^}]+\}/g, '[^/]+')}$`),
}));

/** Prefers a path without parameters, as the router does. */
export function operationOf(method: string, path: string): Operation | undefined {
  return PATTERNS.filter(
    ({ operation, pattern }) => operation.method === method.toLowerCase() && pattern.test(path),
  )
    .map(({ operation }) => operation)
    .sort((left, right) => left.path.split('{').length - right.path.split('{').length)[0];
}

/** Explains how a response differs from the contract. An empty list means that it matches. */
export function contractErrors(method: string, path: string, status: number, body: unknown) {
  const operation = operationOf(method, path);
  if (!operation) return [];
  const response = operation.responses[status];
  if (!response) return [`${operation.operationId} has no response ${status}`];
  if (status === 204) return [];
  const pointer = response.$ref
    ? response.$ref.slice(1)
    : `/paths/${operation.path.replaceAll('/', '~1')}/${operation.method}/responses/${status}`;
  const type = status >= 400 && operation.path !== '/health' ? 'problem+json' : 'json';
  const validate = ajv.getSchema(
    `contract#${encodeURI(`${pointer}/content/application~1${type}/schema`)}`,
  );
  if (!validate) return [`${operation.operationId} has no schema for ${status}`];
  if (validate(body)) return [];
  return (validate.errors ?? []).map((error) => `${error.instancePath} ${error.message}`);
}
