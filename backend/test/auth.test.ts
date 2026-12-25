import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { sha256Hex } from '../src/common/hash.js';
import { PASSWORD, TestApp, Workspace } from './support/app.js';

describe('accounts and access', () => {
  let app: TestApp;
  let shop: Workspace;

  beforeAll(async () => {
    app = await TestApp.start();
    shop = await app.signup();
  });
  afterAll(() => app.stop());

  const login = (email: string, password: string) =>
    app.call('post', '/auth/login', { body: { email, password } });
  const refresh = (refreshToken: string) =>
    app.call('post', '/auth/refresh', { body: { refreshToken } });
  const addMember = async (role: string) => {
    const email = `${role.toLowerCase()}-${Math.random()}@example.com`;
    const member = await shop.post('/users', { name: role, email, password: PASSWORD, role });
    expect(member.status).toBe(201);
    return { id: member.body.id, token: (await login(email, PASSWORD)).body.accessToken };
  };

  it('AC-01.1 sign up creates a workspace that is ready to use', async () => {
    const me = await shop.get('/me');
    expect(me.body.user).toMatchObject({ email: shop.email, role: 'OWNER' });
    expect(me.body.tenant.isDemo).toBe(false);
    const accounts = await shop.get('/carrier-accounts');
    expect(accounts.body.data).toEqual([
      expect.objectContaining({ carrier: { code: 'simulator', name: 'Simulator' }, managed: true }),
    ]);
    expect((await shop.get('/test-receiver')).body.mode).toBe('OK');

    const again = await app.call('post', '/auth/signup', {
      body: {
        workspaceName: 'Other',
        name: 'Other',
        email: shop.email.toUpperCase(),
        password: PASSWORD,
      },
    });
    expect(again).toMatchObject({ status: 409, body: { code: 'email-taken' } });
  });

  it('AC-01.2 a wrong password and an unknown email look the same', async () => {
    const wrong = await login(shop.email, 'not the password');
    const unknown = await login('nobody@example.com', PASSWORD);
    const { requestId: _first, ...left } = wrong.body;
    const { requestId: _second, ...right } = unknown.body;
    expect(wrong.status).toBe(401);
    expect(left).toEqual(right);
    expect(left.code).toBe('invalid-credentials');
  });

  it('AC-01.3 a refresh token works once, with a short time for a second tab', async () => {
    const { refreshToken } = (await login(shop.email, PASSWORD)).body;
    const next = await refresh(refreshToken);
    expect(next.status).toBe(200);
    app.clock.advance(9);
    expect((await refresh(refreshToken)).status).toBe(200);
    app.clock.advance(2);
    expect((await refresh(refreshToken)).status).toBe(401);
    expect((await refresh(next.body.refreshToken)).status).toBe(401);
  });

  it('AC-01.3 refresh tokens end with the log out and after seven days', async () => {
    const first = (await login(shop.email, PASSWORD)).body.refreshToken;
    await app.call('post', '/auth/logout', { body: { refreshToken: first } });
    expect((await refresh(first)).status).toBe(401);
    const other = await app.signup();
    app.clock.advance(7 * 86_400);
    expect((await refresh(other.refreshToken)).status).toBe(401);
    await shop.signIn();
  });

  it('AC-01.4 a new password ends all sessions', async () => {
    const other = await app.signup();
    const change = (currentPassword: string) =>
      other.post('/me/password', { currentPassword, newPassword: 'another long password' });
    expect(await change('wrong password')).toMatchObject({
      status: 400,
      body: { errors: [{ path: 'currentPassword' }] },
    });
    expect((await change(PASSWORD)).status).toBe(204);
    expect((await refresh(other.refreshToken)).status).toBe(401);
    expect((await login(other.email, PASSWORD)).status).toBe(401);
    expect((await login(other.email, 'another long password')).status).toBe(200);
  });

  it('gives an own code for an expired access token', async () => {
    const other = await app.signup();
    app.clock.advance(15 * 60 + 1);
    expect(await other.get('/me')).toMatchObject({ status: 401, body: { code: 'token-expired' } });
    expect(await app.call('get', '/me', { token: `${other.token}x` })).toMatchObject({
      status: 401,
      body: { code: 'unauthenticated' },
    });
    await shop.signIn();
  });

  it('AC-02.2 the last owner stays', async () => {
    const { id } = (await shop.get('/me')).body.user;
    expect(await shop.delete(`/users/${id}`)).toMatchObject({
      status: 409,
      body: { code: 'last-owner' },
    });
    expect((await shop.patch(`/users/${id}`, { role: 'VIEWER' })).status).toBe(409);
    const second = await addMember('OWNER');
    expect((await shop.patch(`/users/${second.id}`, { role: 'VIEWER' })).status).toBe(200);
  });

  it('AC-02.3 a changed role and a removed member take effect at once', async () => {
    const member = await addMember('OPERATOR');
    const register = (trackingNumber: string) =>
      app.call('post', '/shipments', { token: member.token, body: { trackingNumber } });
    expect((await register('SIMN1111111111')).status).toBe(201);
    await shop.patch(`/users/${member.id}`, { role: 'VIEWER' });
    expect((await register('SIMN1111111112')).status).toBe(403);
    expect((await shop.delete(`/users/${member.id}`)).status).toBe(204);
    expect((await app.call('get', '/me', { token: member.token })).status).toBe(401);
  });

  it('AC-02.1 members of another workspace do not exist', async () => {
    const other = await app.signup();
    const { id } = (await other.get('/me')).body.user;
    expect((await shop.patch(`/users/${id}`, { name: 'Changed' })).status).toBe(404);
    expect((await shop.delete(`/users/${id}`)).status).toBe(404);
  });

  it('AC-03.1 shows an API key once and stores only its hash', async () => {
    const { status, body } = await shop.post('/api-keys', { name: 'Server' });
    expect(status).toBe(201);
    const stored = await app.prisma.apiKey.findUniqueOrThrow({ where: { id: body.id } });
    expect(stored.keyHash).toBe(sha256Hex(body.key));
    expect(body.key.startsWith(`${stored.prefix}_`)).toBe(true);
    expect(JSON.stringify(stored)).not.toContain(body.key);
    expect(JSON.stringify((await shop.get('/api-keys')).body)).not.toContain(body.key);
  });

  it('AC-03.1 hashes a key as in the test vector', () => {
    expect(sha256Hex(`tr_3f9a1c02_${'A'.repeat(43)}`)).toBe(
      'e7e6f7473478007d2c12f3c3152310d7d45b186d5f860ccd097315f4ecf67545',
    );
  });

  it('AC-03.2 missing, malformed, unknown, revoked and expired keys give 401', async () => {
    const list = (token?: string) => app.call('get', '/shipments', { token });
    const expected = { status: 401, body: { code: 'unauthenticated' } };
    expect(await list()).toMatchObject(expected);
    expect(await list('tr_short')).toMatchObject(expected);
    expect(await list(`tr_3f9a1c02_${'A'.repeat(43)}`)).toMatchObject(expected);

    const { id, key } = (await shop.post('/api-keys', { name: 'Old' })).body;
    expect((await list(key)).status).toBe(200);
    expect((await shop.delete(`/api-keys/${id}`)).status).toBe(204);
    expect(await list(key)).toMatchObject(expected);

    const expiresAt = new Date(app.clock.now().getTime() + 60_000).toISOString();
    const short = (await shop.post('/api-keys', { name: 'Short', expiresAt })).body.key;
    expect((await list(short)).status).toBe(200);
    app.clock.advance(60);
    expect(await list(short)).toMatchObject(expected);
    const past = await shop.post('/api-keys', { name: 'Past', expiresAt });
    expect(past).toMatchObject({ status: 400, body: { errors: [{ path: 'expiresAt' }] } });
  });

  it('AC-03.3 the scope of a key limits it, and no key manages the workspace', async () => {
    const read = await shop.apiKey('READ');
    const write = await shop.apiKey('READ_WRITE');
    const body = { trackingNumber: 'SIMN2222222222' };
    expect(await app.call('post', '/shipments', { token: read, body })).toMatchObject({
      status: 403,
      body: { code: 'forbidden' },
    });
    expect((await app.call('post', '/shipments', { token: write, body })).status).toBe(201);
    for (const path of ['/me', '/users', '/api-keys', '/carrier-accounts']) {
      expect((await app.call('get', path, { token: write })).status).toBe(403);
    }
  });
});
