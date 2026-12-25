import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { MetadataScanner, Reflector } from '@nestjs/core';
import { AccessRule, accessRuleOf } from '../src/http/access.js';
import { PASSWORD, TestApp, Workspace } from './support/app.js';
import { type Operation, OPERATIONS } from './support/contract.js';

const ROLES = ['VIEWER', 'OPERATOR', 'OWNER'];
const ID = '01900000-0000-7000-8000-000000000001';

describe('AC-02.1 permissions', () => {
  let app: TestApp;
  let shop: Workspace;
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    app = await TestApp.start();
    shop = await app.signup();
    tokens['OWNER'] = shop.token;
    for (const role of ['VIEWER', 'OPERATOR']) {
      const email = `${role}@example.com`.toLowerCase();
      await shop.post('/users', { name: role, email, password: PASSWORD, role });
      const { body } = await app.call('post', '/auth/login', {
        body: { email, password: PASSWORD },
      });
      tokens[role] = body.accessToken;
    }
    tokens['READ'] = await shop.apiKey('READ');
    tokens['READ_WRITE'] = await shop.apiKey('READ_WRITE');
  });
  afterAll(() => app.stop());

  const controllers = () => {
    const { container } = app.nest as unknown as {
      container: { getModules(): Map<string, { controllers: Map<unknown, { instance: object }> }> };
    };
    return [...container.getModules().values()].flatMap((module) =>
      [...module.controllers.values()].map(({ instance }) => instance),
    );
  };

  it('of every operation are those of the API contract', () => {
    const reflector = app.nest.get(Reflector);
    const scanner = new MetadataScanner();
    const actual = controllers().flatMap((controller) =>
      scanner
        .getAllMethodNames(Object.getPrototypeOf(controller) as object)
        .map((name): [string, unknown] => {
          const handler = (controller as Record<string, () => unknown>)[name]!;
          const rule = accessRuleOf(reflector, handler);
          if (typeof rule !== 'object') return [name, rule];
          const { role, key } = rule satisfies AccessRule;
          return [name, `${role} ${key ?? 'no key'}`];
        }),
    );
    const expected = OPERATIONS.map((operation): [string, string] => [
      operation.operationId,
      operation['x-minimum-role']
        ? `${operation['x-minimum-role']} ${operation['x-api-key-scope'] ?? 'no key'}`
        : 'public',
    ]);
    expect(Object.fromEntries(actual)).toEqual(Object.fromEntries(expected));
  });

  const isAllowed = (operation: Operation, caller: string) => {
    const role = operation['x-minimum-role']!;
    if (ROLES.includes(caller)) return ROLES.indexOf(caller) >= ROLES.indexOf(role);
    const scope = operation['x-api-key-scope'];
    return scope !== undefined && (scope === 'READ' || caller === 'READ_WRITE');
  };

  const restricted = OPERATIONS.filter((operation) => operation['x-minimum-role']);

  it.each(['VIEWER', 'OPERATOR', 'OWNER', 'READ', 'READ_WRITE'])(
    'apply to %s on every operation',
    async (caller) => {
      for (const operation of restricted) {
        const path = operation.path.replace('{carrier}', 'other').replace(/\{[^}]+\}/g, ID);
        const { status } = await app.call(operation.method as 'get', path, {
          token: tokens[caller],
          // An unknown field stops permitted calls before they change something.
          body: ['get', 'delete'].includes(operation.method) ? undefined : { unknownField: 1 },
        });
        const allowed = isAllowed(operation, caller);
        expect([operation.operationId, status === 403]).toEqual([operation.operationId, !allowed]);
      }
    },
  );
});
