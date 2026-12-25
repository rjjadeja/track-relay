import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { newId } from '../common/ids.js';
import { AppLogger } from '../common/logger.js';
import { contextOf, setContext } from './request-context.js';

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

export function requestLogging(logger: AppLogger): RequestHandler {
  return (request: Request, response: Response, next: NextFunction) => {
    const given = request.get('x-request-id');
    const requestId = given !== undefined && REQUEST_ID.test(given) ? given : newId();
    setContext(request, { requestId });
    response.setHeader('X-Request-Id', requestId);
    const startedAt = performance.now();
    response.on('finish', () => {
      // The pattern is logged and not the path, so keys inside URLs stay out of the log.
      const route = (request.route as { path?: string } | undefined)?.path ?? 'unmatched';
      logger.info('request', {
        requestId,
        tenantId: contextOf(request).principal?.tenantId,
        method: request.method,
        route,
        status: response.statusCode,
        durationMs: Math.round(performance.now() - startedAt),
      });
    });
    next();
  };
}
