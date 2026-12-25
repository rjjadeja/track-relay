import { Injectable } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AuthenticationService } from '../auth/authentication.service.js';
import { sha256Hex } from '../common/hash.js';
import { ProblemException } from '../common/problem.js';
import { RateLimiter, RateResult } from '../common/rate-limiter.js';
import { clientIp, contextOf, Principal, writeRateHeaders } from './request-context.js';

const API_PREFIX = '/api/v1/';
const TEST_RECEIVER_CALL = /^test-receiver\/([^/]+)$/;

export const LIMITS = {
  apiKey: 120,
  user: 300,
  auth: 10,
  loginPerEmail: 5,
  public: 60,
  hooks: 600,
  testReceiver: 120,
  rejected: 60,
};

/**
 * Identifies the caller and counts the request before the body is read.
 * Permissions are checked later by the access guard.
 */
@Injectable()
export class CredentialsMiddleware {
  constructor(
    private readonly authentication: AuthenticationService,
    private readonly limiter: RateLimiter,
  ) {}

  async use(request: Request, response: Response, next: NextFunction): Promise<void> {
    if (!request.path.startsWith(API_PREFIX)) {
      next();
      return;
    }
    const open = openLimit(request);
    if (open) {
      this.count(response, open.key, open.limit);
      next();
      return;
    }
    const principal = await this.identify(request, response);
    contextOf(request).principal = principal;
    if (principal.kind === 'user') this.count(response, `user:${principal.userId}`, LIMITS.user);
    else this.count(response, `key:${principal.keyId}`, LIMITS.apiKey);
    next();
  }

  private async identify(request: Request, response: Response): Promise<Principal> {
    try {
      return await this.authentication.identify(request.get('authorization'));
    } catch (error) {
      if (error instanceof ProblemException && error.status === 401) {
        this.count(response, `rejected:${clientIp(request)}`, LIMITS.rejected);
      }
      throw error;
    }
  }

  private count(response: Response, key: string, limit: number): void {
    const rate = this.limiter.consume(key, limit);
    writeRateHeaders(response, rate);
    assertAllowed(rate);
  }
}

export function assertAllowed(rate: RateResult): void {
  if (!rate.allowed) {
    throw new ProblemException('rate-limited', 'Too many requests.', {}, rate.resetSeconds);
  }
}

/** Limits of the paths that need no credential. */
function openLimit(request: Request): { key: string; limit: number } | undefined {
  const path = request.path.slice(API_PREFIX.length);
  const ip = clientIp(request);
  if (path.startsWith('auth/')) return { key: `auth:${ip}`, limit: LIMITS.auth };
  if (path.startsWith('public/')) return { key: `public:${ip}`, limit: LIMITS.public };
  if (path.startsWith('hooks/')) {
    const key = path.split('/')[2] ?? '';
    return { key: `hooks:${ip}:${sha256Hex(key)}`, limit: LIMITS.hooks };
  }
  const token = request.method === 'POST' ? TEST_RECEIVER_CALL.exec(path)?.[1] : undefined;
  if (token) return { key: `receiver:${sha256Hex(token)}`, limit: LIMITS.testReceiver };
  return undefined;
}
