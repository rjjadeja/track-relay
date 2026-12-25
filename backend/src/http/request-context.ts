import type { Request, Response } from 'express';
import type { RateResult } from '../common/rate-limiter.js';

export type Role = 'OWNER' | 'OPERATOR' | 'VIEWER';
export type KeyScope = 'READ' | 'READ_WRITE';

export interface UserPrincipal {
  kind: 'user';
  tenantId: string;
  isDemo: boolean;
  userId: string;
  role: Role;
}

export interface KeyPrincipal {
  kind: 'apiKey';
  tenantId: string;
  isDemo: boolean;
  keyId: string;
  scope: KeyScope;
}

export type Principal = UserPrincipal | KeyPrincipal;

export interface RequestContext {
  requestId: string;
  principal?: Principal;
}

const contexts = new WeakMap<Request, RequestContext>();

export function setContext(request: Request, context: RequestContext): void {
  contexts.set(request, context);
}

export function contextOf(request: Request): RequestContext {
  const context = contexts.get(request);
  if (!context) throw new Error('The request has no context.');
  return context;
}

export function clientIp(request: Request): string {
  return request.ip ?? 'unknown';
}

export function writeRateHeaders(response: Response, rate: RateResult): void {
  response.setHeader('RateLimit-Limit', rate.limit);
  response.setHeader('RateLimit-Remaining', rate.remaining);
  response.setHeader('RateLimit-Reset', rate.resetSeconds);
}
