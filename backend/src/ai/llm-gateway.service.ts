import { Inject, Injectable } from '@nestjs/common';
import { addSeconds, Clock } from '../common/clock.js';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { sha256Hex } from '../common/hash.js';
import { newId } from '../common/ids.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { Completion, LlmProvider, ProviderError, ProviderErrorCode } from './provider.js';
import { jsonSchemaOf, Purpose } from './purposes.js';

const TIMEOUT_MS = 8000;
const MAX_ATTEMPTS = 2;
// Room for models that count their reasoning as output.
const MAX_OUTPUT_TOKENS = 1024;
const FAILURES_BEFORE_PAUSE = 3;
const PAUSE_SECONDS = 300;

export const LLM_PROVIDER = Symbol('LLM_PROVIDER');

export type AskOutcome<T> =
  | { kind: 'answer'; value: T }
  /** The provider was called and its answer was not usable. */
  | { kind: 'invalid' }
  /** `called` is false when the budget, a pause or the missing key prevented the call. */
  | { kind: 'unavailable'; called: boolean };

/** The only way to the language model: cache, budget, validation and request log. */
@Injectable()
export class LlmGateway {
  private failuresInARow = 0;
  private pausedUntil = new Date(0);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    /** `null` when no key is configured. */
    @Inject(LLM_PROVIDER) private readonly provider: LlmProvider | null,
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  get mode(): 'ENABLED' | 'FALLBACK' {
    return this.provider ? 'ENABLED' : 'FALLBACK';
  }

  async ask<Input extends object, Output>(
    purpose: Purpose<Input, Output>,
    input: Input,
  ): Promise<AskOutcome<Output>> {
    if (!this.provider) return { kind: 'unavailable', called: false };
    const user = canonicalJson(input);
    const inputHash = sha256Hex(`${purpose.name}\n${purpose.version}\n${user}`);
    const cached = await this.prisma.aiCache.findUnique({ where: { inputHash } });
    if (cached) return { kind: 'answer', value: cached.response as Output };

    let lastError: ProviderErrorCode | undefined;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      if (!(await this.mayCall())) break;
      try {
        const value = await this.call(this.provider, purpose, input, user, inputHash);
        await this.prisma.aiCache.createMany({
          data: {
            inputHash,
            purpose: purpose.name,
            response: value as Prisma.InputJsonValue,
            model: this.config.llm.model,
            createdAt: this.clock.now(),
          },
          skipDuplicates: true,
        });
        return { kind: 'answer', value };
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        lastError = error.code;
        if (!error.mayRetry) break;
      }
    }
    if (lastError === 'INVALID_RESPONSE') return { kind: 'invalid' };
    return { kind: 'unavailable', called: lastError !== undefined };
  }

  private async mayCall(): Promise<boolean> {
    const now = this.clock.now();
    if (this.pausedUntil > now) return false;
    const { maxRequestsPerMinute, maxRequestsPerDay } = this.config.llm;
    const since = (seconds: number) =>
      this.prisma.aiRequest.count({ where: { createdAt: { gt: addSeconds(now, -seconds) } } });
    const [lastMinute, lastDay] = await Promise.all([since(60), since(86_400)]);
    return lastMinute < maxRequestsPerMinute && lastDay < maxRequestsPerDay;
  }

  /** One request to the provider. It is logged without the text of the question. */
  private async call<Input extends object, Output>(
    provider: LlmProvider,
    purpose: Purpose<Input, Output>,
    input: Input,
    user: string,
    inputHash: string,
  ): Promise<Output> {
    const startedAt = performance.now();
    let completion: Completion | undefined;
    let errorCode: ProviderErrorCode | null = null;
    try {
      completion = await provider.complete(
        {
          system: purpose.system,
          user,
          jsonSchema: jsonSchemaOf(purpose),
          maxOutputTokens: MAX_OUTPUT_TOKENS,
        },
        AbortSignal.timeout(TIMEOUT_MS),
      );
      const parsed = purpose.answer.safeParse(parseJson(completion.text));
      if (!parsed.success || purpose.accepts?.(parsed.data, input) === false) {
        throw new ProviderError('INVALID_RESPONSE', true);
      }
      return parsed.data;
    } catch (error) {
      errorCode = error instanceof ProviderError ? error.code : 'HTTP_ERROR';
      throw error;
    } finally {
      this.countResult(errorCode === null);
      await this.prisma.aiRequest.create({
        data: {
          id: newId(),
          purpose: purpose.name,
          provider: provider.name,
          model: this.config.llm.model,
          inputHash,
          success: errorCode === null,
          errorCode,
          latencyMs: Math.round(performance.now() - startedAt),
          promptTokens: completion?.promptTokens,
          completionTokens: completion?.completionTokens,
          createdAt: this.clock.now(),
        },
      });
    }
  }

  private countResult(success: boolean): void {
    this.failuresInARow = success ? 0 : this.failuresInARow + 1;
    if (this.failuresInARow < FAILURES_BEFORE_PAUSE) return;
    this.failuresInARow = 0;
    this.pausedUntil = addSeconds(this.clock.now(), PAUSE_SECONDS);
  }
}

/** JSON with sorted keys, so that equal questions have equal cache keys. */
function canonicalJson(input: object): string {
  return JSON.stringify(
    Object.fromEntries(Object.entries(input).sort(([left], [right]) => (left < right ? -1 : 1))),
  );
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
