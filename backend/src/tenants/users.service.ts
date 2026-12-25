import { Injectable } from '@nestjs/common';
import { hashPassword } from '../auth/passwords.js';
import { Clock } from '../common/clock.js';
import { decodeCursor, olderThan, timeAndId, toPage } from '../common/cursor.js';
import { newId } from '../common/ids.js';
import { notFound, ProblemException } from '../common/problem.js';
import { assertQuota } from '../common/quotas.js';
import { isUniqueViolation, PrismaService, Tx } from '../database/prisma.service.js';
import type { Role, UserPrincipal } from '../http/request-context.js';
import { lockTenant } from './tenant.lock.js';
import { toUserView } from './views.js';
import { emailTaken } from './workspaces.service.js';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  async list(tenantId: string, query: { limit: number; cursor?: string }) {
    const after = decodeCursor(query.cursor, {}, timeAndId);
    const rows = await this.prisma.user.findMany({
      where: { tenantId, ...olderThan('createdAt', after) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    return toPage(
      rows,
      query.limit,
      {},
      (row) => [row.createdAt.toISOString(), row.id],
      (users) => users.map(toUserView),
    );
  }

  async create(
    caller: UserPrincipal,
    input: { name: string; email: string; password: string; role: Role },
  ) {
    assertNotDemo(caller);
    const passwordHash = await hashPassword(input.password);
    try {
      return await this.prisma.withTransaction(async (tx) => {
        await lockTenant(tx, caller.tenantId);
        const count = await tx.user.count({ where: { tenantId: caller.tenantId } });
        assertQuota('members', count + 1, caller.isDemo);
        const user = await tx.user.create({
          data: {
            id: newId(),
            tenantId: caller.tenantId,
            name: input.name,
            email: input.email,
            role: input.role,
            passwordHash,
            createdAt: this.clock.now(),
          },
        });
        return toUserView(user);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw emailTaken();
      throw error;
    }
  }

  async update(caller: UserPrincipal, id: string, input: { name?: string; role?: Role }) {
    assertNotDemo(caller);
    return this.prisma.withTransaction(async (tx) => {
      const user = await this.lockMember(tx, caller.tenantId, id);
      if (user.role === 'OWNER' && input.role !== undefined && input.role !== 'OWNER') {
        await assertOtherOwner(tx, caller.tenantId, id);
      }
      return toUserView(await tx.user.update({ where: { id }, data: input }));
    });
  }

  async remove(caller: UserPrincipal, id: string): Promise<void> {
    assertNotDemo(caller);
    await this.prisma.withTransaction(async (tx) => {
      const user = await this.lockMember(tx, caller.tenantId, id);
      if (user.role === 'OWNER') await assertOtherOwner(tx, caller.tenantId, id);
      await tx.user.delete({ where: { id } });
    });
  }

  private async lockMember(tx: Tx, tenantId: string, id: string) {
    await lockTenant(tx, tenantId);
    const user = await tx.user.findFirst({ where: { id, tenantId } });
    if (!user) throw notFound('The member');
    return user;
  }
}

function assertNotDemo(caller: UserPrincipal): void {
  if (caller.isDemo) {
    throw new ProblemException('demo-restricted', 'Members of the demo cannot be changed.');
  }
}

async function assertOtherOwner(tx: Tx, tenantId: string, id: string): Promise<void> {
  const others = await tx.user.count({ where: { tenantId, role: 'OWNER', id: { not: id } } });
  if (others === 0) {
    throw new ProblemException('last-owner', 'A workspace needs at least one owner.');
  }
}
