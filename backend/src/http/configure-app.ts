import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import helmet from 'helmet';
import { APP_CONFIG, AppConfig } from '../common/config.js';
import { AppLogger } from '../common/logger.js';
import { AccessGuard } from './access.js';
import { apiDocs } from './api-docs.js';
import { bodyParsers } from './body.js';
import { clientAddress } from './client-address.js';
import { CredentialsMiddleware } from './credentials.middleware.js';
import { ProblemFilter } from './problem.filter.js';
import { requestLogging } from './request-logging.js';
import { TrafficReport } from './traffic-report.js';

/** Everything around the controllers. The application and the tests share it. */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get<AppConfig>(APP_CONFIG);
  const logger = app.get(AppLogger);
  const filter = app.get(ProblemFilter);
  const credentials = app.get(CredentialsMiddleware);
  const trafficReport = app.get(TrafficReport).middleware;

  /** Errors before the controllers become problem documents as well. */
  const guarded =
    (handler: (request: Request, response: Response, next: NextFunction) => unknown) =>
    (request: Request, response: Response, next: NextFunction) => {
      const forward = (error?: unknown) => {
        if (error) filter.respond(error, request, response);
        else next();
      };
      Promise.try(() => handler(request, response, forward)).catch(forward);
    };

  app.useLogger(logger);
  // Limits depend on the path, so another spelling of a path must not reach a controller.
  app.set('case sensitive routing', true);
  app.set('trust proxy', config.trustProxyHops);
  app.use(clientAddress(config.clientIpHeader));
  app.set('etag', false);
  if (trafficReport) app.use(trafficReport);
  app.use(requestLogging(logger));
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }) as RequestHandler);
  app.enableCors({
    origin: config.corsAllowedOrigins,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
    exposedHeaders: [
      'RateLimit-Limit',
      'RateLimit-Remaining',
      'RateLimit-Reset',
      'Retry-After',
      'X-Request-Id',
    ],
    maxAge: 600,
  });
  app.use('/api', apiDocs());
  app.use(guarded((request, response, next) => credentials.use(request, response, next)));
  app.use(guarded(bodyParsers()));
  app.useGlobalGuards(app.get(AccessGuard));
  app.useGlobalFilters(filter);
}
