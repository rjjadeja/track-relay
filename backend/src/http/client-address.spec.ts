import type { AddressInfo } from 'node:net';
import { describe, expect, it } from '@jest/globals';
import express from 'express';
import { clientAddress } from './client-address.js';

async function addressSeen(header: string, headers: Record<string, string>): Promise<string> {
  const app = express();
  app.use(clientAddress(header));
  app.get('/', (request, response) => {
    response.send(request.ip);
  });
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;
    return await (await fetch(`http://127.0.0.1:${port}/`, { headers })).text();
  } finally {
    server.close();
  }
}

describe('clientAddress', () => {
  const forwarded = { 'CF-Connecting-IP': '203.0.113.7' };

  it('uses the named header', async () => {
    expect(await addressSeen('CF-Connecting-IP', forwarded)).toBe('203.0.113.7');
  });

  it('keeps the address of the connection when the header is missing', async () => {
    expect(await addressSeen('CF-Connecting-IP', {})).toBe('127.0.0.1');
  });

  it('ignores the header when no name is set', async () => {
    expect(await addressSeen('', forwarded)).toBe('127.0.0.1');
  });
});
