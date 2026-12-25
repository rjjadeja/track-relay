import { guardian, type GuardianMiddleware } from '@api-guardian/node';
import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { Request } from 'express';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { contextOf } from './request-context.js';

/** Reports the outline of each request to API Guardian, when that is switched on. */
@Injectable()
export class TrafficReport implements OnApplicationShutdown {
  readonly middleware?: GuardianMiddleware;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    if (!config.apiGuardian) return;
    this.middleware = guardian<Request>({
      ...config.apiGuardian,
      enabled: true,
      truncateIp: true,
      excludeRoutes: ['/health'],
      clientId: caller,
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.middleware?.shutdown();
  }
}

/** Tells callers apart. The value is hashed before it leaves the service. */
function caller(request: Request): string | undefined {
  const { principal } = contextOf(request);
  if (!principal) return request.ip;
  return principal.kind === 'user' ? principal.userId : principal.keyId;
}
