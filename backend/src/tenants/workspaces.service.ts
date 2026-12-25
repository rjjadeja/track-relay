import { Injectable } from '@nestjs/common';
import { hashPassword } from '../auth/passwords.js';
import { CarrierAccountsService } from '../carriers/carrier-accounts.service.js';
import { Clock } from '../common/clock.js';
import { newId } from '../common/ids.js';
import { ProblemException } from '../common/problem.js';
import { RandomSource } from '../common/random.js';
import { isUniqueViolation, PrismaService } from '../database/prisma.service.js';

export interface NewWorkspace {
  workspaceName: string;
  name: string;
  email: string;
  password: string;
  isDemo?: boolean;
}

@Injectable()
export class WorkspacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: CarrierAccountsService,
    private readonly clock: Clock,
    private readonly random: RandomSource,
  ) {}

  /** Creates the workspace with its owner, simulator account and test receiver. */
  async create(input: NewWorkspace) {
    const passwordHash = await hashPassword(input.password);
    const createdAt = this.clock.now();
    try {
      return await this.prisma.withTransaction(async (tx) => {
        const tenant = await tx.tenant.create({
          data: {
            id: newId(),
            name: input.workspaceName,
            isDemo: input.isDemo ?? false,
            createdAt,
          },
        });
        const owner = await tx.user.create({
          data: {
            id: newId(),
            tenantId: tenant.id,
            email: input.email,
            name: input.name,
            passwordHash,
            role: 'OWNER',
            createdAt,
          },
        });
        await this.accounts.createSimulatorAccount(tx, tenant.id);
        await tx.testReceiver.create({
          data: { tenantId: tenant.id, token: this.random.bytes(24).toString('hex') },
        });
        return { ...owner, tenant };
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw emailTaken();
      throw error;
    }
  }
}

export function emailTaken(): ProblemException {
  return new ProblemException('email-taken', 'An account with this email exists already.');
}
