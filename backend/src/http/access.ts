import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ProblemException } from '../common/problem.js';
import { contextOf, KeyScope, Principal, Role, UserPrincipal } from './request-context.js';

export interface AccessRule {
  role: Role;
  /** Scope that an API key needs. `null` means that only a signed in user may call. */
  key: KeyScope | null;
}

const ACCESS = 'track-relay:access';
const PUBLIC = 'public';
const ROLE_RANK: Record<Role, number> = { VIEWER: 0, OPERATOR: 1, OWNER: 2 };

export const Access = (role: Role, key: KeyScope | null) => SetMetadata(ACCESS, { role, key });
export const Public = () => SetMetadata(ACCESS, PUBLIC);

export function accessRuleOf(reflector: Reflector, handler: () => unknown) {
  return reflector.get<AccessRule | typeof PUBLIC | undefined>(ACCESS, handler);
}

export function isAllowed(principal: Principal, rule: AccessRule): boolean {
  if (principal.kind === 'user') return ROLE_RANK[principal.role] >= ROLE_RANK[rule.role];
  if (rule.key === null) return false;
  return rule.key === 'READ' || principal.scope === 'READ_WRITE';
}

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const rule = accessRuleOf(this.reflector, context.getHandler() as () => unknown);
    if (rule === PUBLIC) return true;
    if (!rule) throw new Error(`${context.getClass().name} has an operation without access rule.`);
    const { principal } = contextOf(context.switchToHttp().getRequest<Request>());
    if (!principal) throw new ProblemException('unauthenticated');
    if (!isAllowed(principal, rule)) {
      throw new ProblemException('forbidden', 'Your credential does not allow this operation.');
    }
    return true;
  }
}

/** The caller. Guards make sure that it exists on every operation that is not public. */
export const Caller = createParamDecorator((_: unknown, context: ExecutionContext): Principal => {
  return contextOf(context.switchToHttp().getRequest<Request>()).principal!;
});

export const CurrentUser = createParamDecorator(
  (_: unknown, context: ExecutionContext): UserPrincipal => {
    const { principal } = contextOf(context.switchToHttp().getRequest<Request>());
    if (principal?.kind !== 'user') throw new ProblemException('forbidden');
    return principal;
  },
);
