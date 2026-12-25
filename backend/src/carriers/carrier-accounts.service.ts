import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { decodeCursor, toPage } from '../common/cursor.js';
import { sha256Hex } from '../common/hash.js';
import { newId } from '../common/ids.js';
import { FieldError, notFound, ProblemException } from '../common/problem.js';
import { RandomSource } from '../common/random.js';
import { SecretBox, secretContext } from '../common/secret-box.js';
import { newWebhookSecret } from '../common/webhook-signature.js';
import { PrismaService, Tx } from '../database/prisma.service.js';
import type { CarrierAccount } from '../generated/prisma/client.js';
import type { UserPrincipal } from '../http/request-context.js';
import { lockTenant } from '../tenants/tenant.lock.js';
import { z } from 'zod';
import type { CarrierAdapter, CarrierCredentials } from './adapter.js';
import { SIMULATOR_CODE, SIMULATOR_SECRET_FIELD } from './adapters/simulator.adapter.js';
import { CarrierRegistry } from './registry.js';

const INBOUND_KEY_BYTES = 24;
export const codeKey = z.tuple([z.string()]);

@Injectable()
export class CarrierAccountsService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly registry: CarrierRegistry,
    private readonly secrets: SecretBox,
    private readonly random: RandomSource,
    private readonly clock: Clock,
  ) {}

  async list(tenantId: string, query: { limit: number; cursor?: string }) {
    const after = decodeCursor(query.cursor, {}, codeKey);
    const rows = await this.prisma.carrierAccount.findMany({
      where: { tenantId, ...(after ? { carrierCode: { gt: after[0] } } : {}) },
      orderBy: { carrierCode: 'asc' },
      take: query.limit + 1,
    });
    return toPage(
      rows,
      query.limit,
      {},
      (row) => [row.carrierCode],
      (accounts) => accounts.map((account) => this.toView(account)),
    );
  }

  async get(tenantId: string, carrierCode: string) {
    return this.toView(await this.find(this.prisma, tenantId, carrierCode));
  }

  async put(
    caller: UserPrincipal,
    carrierCode: string,
    input: { credentials: CarrierCredentials; enabled: boolean },
  ) {
    const adapter = this.configurable(carrierCode);
    if (caller.isDemo) {
      throw new ProblemException(
        'demo-restricted',
        'The demo is shared, so real credentials cannot be stored.',
      );
    }
    assertCredentials(adapter, input.credentials);
    const { tenantId } = caller;
    const values = {
      ...this.sealCredentials(tenantId, carrierCode, input.credentials),
      status: input.enabled ? ('ACTIVE' as const) : ('DISABLED' as const),
    };
    return this.prisma.withTransaction(async (tx) => {
      await lockTenant(tx, tenantId);
      const where = { tenantId_carrierCode: { tenantId, carrierCode } };
      const existing = await tx.carrierAccount.findUnique({ where });
      const account = existing
        ? await tx.carrierAccount.update({ where, data: values })
        : await tx.carrierAccount.create({
            data: {
              id: newId(),
              tenantId,
              carrierCode,
              createdAt: this.clock.now(),
              ...values,
              ...this.newInboundKey(tenantId, carrierCode),
            },
          });
      return { created: !existing, account: this.toView(account) };
    });
  }

  async remove(tenantId: string, carrierCode: string): Promise<void> {
    if (carrierCode === SIMULATOR_CODE) throw managed();
    const { count } = await this.prisma.carrierAccount.deleteMany({
      where: { tenantId, carrierCode },
    });
    if (count === 0) throw notFound('The carrier account');
  }

  async rotateInboundKey(tenantId: string, carrierCode: string) {
    const account = await this.find(this.prisma, tenantId, carrierCode);
    const updated = await this.prisma.carrierAccount.update({
      where: { id: account.id, tenantId },
      data: this.newInboundKey(tenantId, carrierCode),
    });
    return this.toView(updated);
  }

  /** Every workspace has a simulator account whose secret is made by this system. */
  async createSimulatorAccount(tx: Tx, tenantId: string): Promise<void> {
    const credentials = {
      [SIMULATOR_SECRET_FIELD]: newWebhookSecret((length) => this.random.bytes(length)),
    };
    await tx.carrierAccount.create({
      data: {
        id: newId(),
        tenantId,
        carrierCode: SIMULATOR_CODE,
        createdAt: this.clock.now(),
        ...this.sealCredentials(tenantId, SIMULATOR_CODE, credentials),
        ...this.newInboundKey(tenantId, SIMULATOR_CODE),
      },
    });
  }

  credentialsOf(account: CarrierAccount): CarrierCredentials {
    const context = secretContext.credentials(account.tenantId, account.carrierCode);
    return JSON.parse(this.secrets.decrypt(account.credentialsEnc, context)) as CarrierCredentials;
  }

  inboundKeyOf(account: CarrierAccount): string {
    const context = secretContext.inboundKey(account.tenantId, account.carrierCode);
    return this.secrets.decrypt(account.inboundKeyEnc, context);
  }

  findByInboundKey(carrierCode: string, key: string): Promise<CarrierAccount | null> {
    return this.prisma.carrierAccount.findFirst({
      where: { inboundKeyHash: sha256Hex(key), carrierCode, status: { not: 'DISABLED' } },
    });
  }

  /** Polling of the account stops until new credentials are stored. */
  async markAuthFailed(accountId: string): Promise<void> {
    await this.prisma.carrierAccount.updateMany({
      where: { id: accountId, status: 'ACTIVE' },
      data: { status: 'AUTH_FAILED' },
    });
  }

  private async find(tx: Tx, tenantId: string, carrierCode: string): Promise<CarrierAccount> {
    const account = await tx.carrierAccount.findUnique({
      where: { tenantId_carrierCode: { tenantId, carrierCode } },
    });
    if (!account) throw notFound('The carrier account');
    return account;
  }

  private configurable(carrierCode: string): CarrierAdapter {
    const adapter = this.registry.find(carrierCode);
    if (!adapter) throw notFound('The carrier');
    if (carrierCode === SIMULATOR_CODE) throw managed();
    if (adapter.meta.availability === 'STUB') {
      throw new ProblemException(
        'carrier-not-available',
        `${adapter.meta.name} has no public documentation to build from yet.`,
      );
    }
    return adapter;
  }

  private sealCredentials(tenantId: string, carrierCode: string, credentials: CarrierCredentials) {
    return {
      credentialsEnc: this.secrets.encrypt(
        JSON.stringify(credentials),
        secretContext.credentials(tenantId, carrierCode),
      ),
      configuredFields: Object.keys(credentials).sort(),
    };
  }

  private newInboundKey(tenantId: string, carrierCode: string) {
    const key = this.random.bytes(INBOUND_KEY_BYTES).toString('hex');
    return {
      inboundKeyHash: sha256Hex(key),
      inboundKeyEnc: this.secrets.encrypt(key, secretContext.inboundKey(tenantId, carrierCode)),
    };
  }

  private toView(account: CarrierAccount) {
    const { meta, capabilities } = this.registry.get(account.carrierCode);
    const isSimulator = account.carrierCode === SIMULATOR_CODE;
    const hasSecret =
      meta.webhookSecretField !== null &&
      account.configuredFields.includes(meta.webhookSecretField);
    return {
      carrier: this.registry.refOf(account.carrierCode),
      status: account.status,
      configuredFields: account.configuredFields,
      inboundWebhookUrl: capabilities.webhooks
        ? `${this.config.publicApiUrl}/api/v1/hooks/${meta.hookSlug}/${this.inboundKeyOf(account)}`
        : null,
      webhookVerification: !capabilities.webhooks
        ? 'NOT_SUPPORTED'
        : hasSecret
          ? 'CONFIGURED'
          : 'MISSING_TOKEN',
      simulatorWebhookSecret: isSimulator
        ? this.credentialsOf(account)[SIMULATOR_SECRET_FIELD]
        : null,
      managed: isSimulator,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
    };
  }
}

function managed(): ProblemException {
  return new ProblemException(
    'carrier-managed',
    'The simulator account is managed by the system and cannot be changed.',
  );
}

function assertCredentials(adapter: CarrierAdapter, credentials: CarrierCredentials): void {
  const fields = adapter.meta.credentialFields;
  const errors: FieldError[] = [
    ...Object.keys(credentials)
      .filter((name) => !fields.some((field) => field.name === name))
      .map((name) => ({
        path: `credentials.${name}`,
        code: 'unknown_field',
        message: 'This field is not known.',
      })),
    ...fields
      .filter((field) => field.required && credentials[field.name] === undefined)
      .map((field) => ({
        path: `credentials.${field.name}`,
        code: 'required',
        message: `${field.label} is required.`,
      })),
  ];
  if (errors.length > 0) {
    throw new ProblemException('validation-failed', 'The credentials are not complete.', {
      errors,
    });
  }
}
