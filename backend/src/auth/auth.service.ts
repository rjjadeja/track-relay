import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { fieldProblem, notFound, ProblemException } from '../common/problem.js';
import { PrismaService } from '../database/prisma.service.js';
import type { UserPrincipal } from '../http/request-context.js';
import { NewWorkspace, WorkspacesService } from '../tenants/workspaces.service.js';
import { toTenantView, toUserView } from '../tenants/views.js';
import { hashPassword, verifyPassword } from './passwords.js';
import { SessionsService } from './sessions.service.js';

@Injectable()
export class AuthService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly workspaces: WorkspacesService,
    private readonly sessions: SessionsService,
  ) {}

  async signup(input: NewWorkspace) {
    return this.sessions.open(await this.workspaces.create(input));
  }

  async login(email: string, password: string) {
    const account = await this.prisma.user.findUnique({
      where: { email },
      include: { tenant: true },
    });
    const valid = await verifyPassword(account?.passwordHash, password);
    if (!account || !valid) {
      throw new ProblemException('invalid-credentials', 'The email or the password is wrong.');
    }
    return this.sessions.open(account);
  }

  async demoLogin() {
    if (!this.config.demoMode) throw notFound('The demo');
    const account = await this.prisma.user.findFirst({
      where: { email: this.config.demoEmail, tenant: { isDemo: true } },
      include: { tenant: true },
    });
    if (!account) throw notFound('The demo');
    return this.sessions.open(account);
  }

  async me(caller: UserPrincipal) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: caller.userId },
      include: { tenant: true },
    });
    return { user: toUserView(user), tenant: toTenantView(user.tenant) };
  }

  async changePassword(caller: UserPrincipal, currentPassword: string, newPassword: string) {
    if (caller.isDemo) {
      throw new ProblemException('demo-restricted', 'The demo password cannot be changed.');
    }
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: caller.userId } });
    if (!(await verifyPassword(user.passwordHash, currentPassword))) {
      throw fieldProblem('currentPassword', 'wrong_password', 'The current password is wrong.');
    }
    const passwordHash = await hashPassword(newPassword);
    await this.prisma.withTransaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await this.sessions.revoke(tx, { userId: user.id });
    });
  }
}
