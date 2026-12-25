import { Injectable } from '@nestjs/common';
import { ApiKeysService } from '../api-keys/api-keys.service.js';
import { ProblemException } from '../common/problem.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Principal } from '../http/request-context.js';
import { AccessTokens } from './access-tokens.js';

const BEARER = /^Bearer +(\S+)$/i;

/** Turns the `Authorization` header into the caller, or throws a 401. */
@Injectable()
export class AuthenticationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: AccessTokens,
    private readonly apiKeys: ApiKeysService,
  ) {}

  async identify(header: string | undefined): Promise<Principal> {
    const credential = header === undefined ? undefined : BEARER.exec(header)?.[1];
    if (credential === undefined) {
      throw new ProblemException('unauthenticated', 'Send a bearer credential.');
    }
    return credential.startsWith('tr_')
      ? this.apiKeys.authenticate(credential)
      : this.identifyUser(credential);
  }

  /** The role comes from the database, so a change takes effect on the next request. */
  private async identifyUser(token: string): Promise<Principal> {
    const { userId, tenantId } = await this.tokens.verify(token);
    const user = await this.prisma.user.findFirst({
      where: { id: userId, tenantId },
      select: { role: true, tenant: { select: { isDemo: true } } },
    });
    if (!user) throw new ProblemException('unauthenticated', 'The credential is not valid.');
    return { kind: 'user', tenantId, userId, role: user.role, isDemo: user.tenant.isDemo };
  }
}
