import { Injectable } from '@nestjs/common';
import { addSeconds, Clock } from '../common/clock.js';
import { sha256Hex } from '../common/hash.js';
import { newId } from '../common/ids.js';
import { ProblemException } from '../common/problem.js';
import { RandomSource } from '../common/random.js';
import { PrismaService, Tx } from '../database/prisma.service.js';
import type { Tenant, User } from '../generated/prisma/client.js';
import { toTenantView, toUserView } from '../tenants/views.js';
import { ACCESS_TOKEN_SECONDS, AccessTokens } from './access-tokens.js';

const REFRESH_SECONDS = 7 * 86_400;
const REUSE_GRACE_MS = 10_000;

type Account = User & { tenant: Tenant };

@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: AccessTokens,
    private readonly clock: Clock,
    private readonly random: RandomSource,
  ) {}

  async open(account: Account, tx: Tx = this.prisma, familyId: string = newId()) {
    const now = this.clock.now();
    const refreshToken = this.random.bytes(32).toString('base64url');
    const refreshExpiresAt = addSeconds(now, REFRESH_SECONDS);
    await tx.refreshToken.create({
      data: {
        id: newId(),
        userId: account.id,
        familyId,
        tokenHash: sha256Hex(refreshToken),
        expiresAt: refreshExpiresAt,
        createdAt: now,
      },
    });
    return {
      accessToken: await this.tokens.issue(account.id, account.tenantId),
      expiresIn: ACCESS_TOKEN_SECONDS,
      refreshToken,
      refreshExpiresAt,
      user: toUserView(account),
      tenant: toTenantView(account.tenant),
    };
  }

  /** A token works once. A second use soon after the first one covers two open tabs. */
  async refresh(refreshToken: string) {
    const tokenHash = sha256Hex(refreshToken);
    const session = await this.prisma.withTransaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM refresh_token WHERE token_hash = ${tokenHash} FOR UPDATE`;
      const stored = await tx.refreshToken.findUnique({
        where: { tokenHash },
        include: { user: { include: { tenant: true } } },
      });
      const now = this.clock.now();
      if (!stored || stored.revokedAt || stored.expiresAt <= now) return undefined;
      if (stored.usedAt && now.getTime() - stored.usedAt.getTime() > REUSE_GRACE_MS) {
        await this.revoke(tx, { familyId: stored.familyId });
        return undefined;
      }
      if (!stored.usedAt) {
        await tx.refreshToken.update({ where: { tokenHash }, data: { usedAt: now } });
      }
      return this.open(stored.user, tx, stored.familyId);
    });
    if (!session) {
      throw new ProblemException('unauthenticated', 'The refresh token is not valid.');
    }
    return session;
  }

  async close(refreshToken: string): Promise<void> {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256Hex(refreshToken) },
    });
    if (stored) await this.revoke(this.prisma, { familyId: stored.familyId });
  }

  async revoke(tx: Tx, where: { familyId: string } | { userId: string }): Promise<void> {
    await tx.refreshToken.updateMany({
      where: { ...where, revokedAt: null },
      data: { revokedAt: this.clock.now() },
    });
  }
}
