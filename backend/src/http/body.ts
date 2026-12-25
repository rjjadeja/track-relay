import express, { NextFunction, Request, RequestHandler, Response } from 'express';
import { ProblemException } from '../common/problem.js';

const HOOK_PATH = /^\/api\/v1\/(hooks\/|test-receiver\/)/;
const SHIPMENTS_PATH = /^\/api\/v1\/shipments\/?$/;

/** Parses JSON bodies. Webhook bodies stay raw bytes, because their signature covers the bytes. */
export function bodyParsers(): RequestHandler {
  const raw = express.raw({ type: () => true, limit: '256kb' });
  const large = express.json({ type: () => true, limit: '1mb' });
  const normal = express.json({ type: () => true, limit: '64kb' });

  return (request: Request, response: Response, next: NextFunction) => {
    if (hasBody(request) && !request.is(['json', '+json'])) {
      next(new ProblemException('unsupported-media-type', 'Send the body as application/json.'));
      return;
    }
    const isHook = request.method === 'POST' && HOOK_PATH.test(request.path);
    const parser = isHook ? raw : SHIPMENTS_PATH.test(request.path) ? large : normal;
    void parser(request, response, next);
  };
}

function hasBody(request: Request): boolean {
  const length = request.headers['content-length'];
  return (
    request.headers['transfer-encoding'] !== undefined || (length !== undefined && length !== '0')
  );
}

export function parseJsonBody(raw: Buffer): unknown {
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    throw new ProblemException('malformed-body', 'The request body is not valid JSON.');
  }
}

/** The exact bytes of a webhook request. */
export function rawBodyOf(request: Request): Buffer {
  return Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
}

export function singleHeaders(request: Request): Record<string, string> {
  return Object.fromEntries(
    Object.entries(request.headers).flatMap(([name, value]) =>
      typeof value === 'string' ? [[name, value]] : [],
    ),
  );
}
