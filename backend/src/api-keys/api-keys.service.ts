import { Injectable } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { decodeCursor, olderThan, timeAndId, toPage } from '../common/cursor.js';
import { sha256Hex } from '../common/hash.js';
import { newId } from '../common/ids.js';
import { fieldProblem, notFound, ProblemException } from '../common/problem.js';
import { assertQuota } from '../common/quotas.js';
import { RandomSource } from '../common/random.js';
import { PrismaService } from '../database/prisma.service.js';
import type { ApiKey } from '../generated/prisma/client.js';
import type { KeyPrincipal, KeyScope, UserPrincipal } from '../http/request-context.js';
import { lockTenant } from '../tenants/tenant.lock.js';

const KEY_FORMAT = /^tr_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/;
const PREFIX_LENGTH = 11;
const LAST_USED_PRECISION_MS = 60_000;

@Injectable()
export class ApiKeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly random: RandomSource,
  ) {}

  async authenticate(key: string): Promise<KeyPrincipal> {
    const stored = KEY_FORMAT.test(key)
      ? await this.prisma.apiKey.findUnique({
          where: { keyHash: sha256Hex(key) },
          include: { tenant: { select: { isDemo: true } } },
        })
      : null;
    const now = this.clock.now();
    if (!stored || stored.revokedAt || (stored.expiresAt && stored.expiresAt <= now)) {
      throw new ProblemException('unauthenticated', 'The credential is not valid.');
    }
    await this.touch(stored, now);
    return {
      kind: 'apiKey',
      tenantId: stored.tenantId,
      isDemo: stored.tenant.isDemo,
      keyId: stored.id,
      scope: stored.scope,
    };
  }

  async list(tenantId: string, query: { limit: number; cursor?: string }) {
    const after = decodeCursor(query.cursor, {}, timeAndId);
    const rows = await this.prisma.apiKey.findMany({
      where: { tenantId, ...olderThan('createdAt', after) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    return toPage(
      rows,
      query.limit,
      {},
      (row) => [row.createdAt.toISOString(), row.id],
      (keys) => keys.map(toKeyView),
    );
  }

  async create(
    caller: UserPrincipal,
    input: { name: string; scope: KeyScope; expiresAt?: Date | null },
  ) {
    const now = this.clock.now();
    if (input.expiresAt && input.expiresAt <= now) {
      throw fieldProblem('expiresAt', 'not_in_future', 'The expiry must be in the future.');
    }
    const prefix = `tr_${this.random.bytes(4).toString('hex')}`;
    const key = `${prefix}_${this.random.bytes(32).toString('base64url')}`;
    const stored = await this.prisma.withTransaction(async (tx) => {
      await lockTenant(tx, caller.tenantId);
      const active = await tx.apiKey.count({
        where: {
          tenantId: caller.tenantId,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
      });
      assertQuota('apiKeys', active + 1, caller.isDemo);
      return tx.apiKey.create({
        data: {
          id: newId(),
          tenantId: caller.tenantId,
          name: input.name,
          prefix: prefix.slice(0, PREFIX_LENGTH),
          keyHash: sha256Hex(key),
          scope: input.scope,
          createdBy: caller.userId,
          expiresAt: input.expiresAt ?? null,
          createdAt: now,
        },
      });
    });
    return { ...toKeyView(stored), key };
  }

  async revoke(tenantId: string, id: string): Promise<void> {
    const key = await this.prisma.apiKey.findFirst({ where: { id, tenantId } });
    if (!key) throw notFound('The API key');
    await this.prisma.apiKey.updateMany({
      where: { id, tenantId, revokedAt: null },
      data: { revokedAt: this.clock.now() },
    });
  }

  private async touch(key: ApiKey, now: Date): Promise<void> {
    if (key.lastUsedAt && now.getTime() - key.lastUsedAt.getTime() < LAST_USED_PRECISION_MS) return;
    await this.prisma.apiKey.updateMany({ where: { id: key.id }, data: { lastUsedAt: now } });
  }
}

function toKeyView(key: ApiKey) {
  const { id, name, prefix, scope, createdAt, lastUsedAt, expiresAt, revokedAt } = key;
  return { id, name, prefix, scope, createdAt, lastUsedAt, expiresAt, revokedAt };
}
