import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { CarrierError } from './adapter.js';

const TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export interface CarrierRequest {
  method: 'GET' | 'POST';
  url: string;
  headers?: Record<string, string>;
  json?: unknown;
}

/** Calls carrier APIs and turns every failure into a `CarrierError` that holds no URL. */
@Injectable()
export class CarrierHttp {
  async request<T>(request: CarrierRequest, schema: z.ZodType<T>): Promise<T> {
    const text = await this.send(request);
    const result = schema.safeParse(parseJson(text));
    if (!result.success) throw new CarrierError('MALFORMED', 'The response has another format.');
    return result.data;
  }

  private async send(request: CarrierRequest): Promise<string> {
    try {
      const response = await fetch(request.url, {
        method: request.method,
        headers: {
          accept: 'application/json',
          ...(request.json === undefined ? {} : { 'content-type': 'application/json' }),
          ...request.headers,
        },
        body: request.json === undefined ? undefined : JSON.stringify(request.json),
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      assertSuccess(response);
      return await readLimited(response);
    } catch (error) {
      if (error instanceof CarrierError) throw error;
      const isTimeout = error instanceof Error && error.name === 'TimeoutError';
      throw isTimeout
        ? new CarrierError('TIMEOUT', 'The carrier did not answer in time.')
        : new CarrierError('NETWORK', 'The carrier could not be reached.');
    }
  }
}

function assertSuccess(response: Response): void {
  const { status } = response;
  if (response.ok) return;
  if (status === 401 || status === 403) throw new CarrierError('AUTH', `HTTP ${status}`);
  if (status === 429) {
    throw new CarrierError('RATE_LIMITED', 'HTTP 429', retryAfter(response.headers));
  }
  if (status >= 500) throw new CarrierError('HTTP_5XX', `HTTP ${status}`);
  if (status >= 400) throw new CarrierError('REJECTED', `HTTP ${status}`);
  throw new CarrierError('MALFORMED', `HTTP ${status}`);
}

function retryAfter(headers: Headers): number | undefined {
  const value = headers.get('retry-after');
  return value !== null && /^\d+$/.test(value) ? Number(value) : undefined;
}

async function readLimited(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > MAX_RESPONSE_BYTES) {
      throw new CarrierError('MALFORMED', 'The response is too large.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new CarrierError('MALFORMED', 'The response is not JSON.');
  }
}
