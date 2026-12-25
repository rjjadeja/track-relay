import { Injectable } from '@nestjs/common';
import { addSeconds, Clock } from '../common/clock.js';
import { PrismaService } from '../database/prisma.service.js';
import type { CarrierAdapter, RateLimit } from './adapter.js';

const DEFAULT_BLOCK_SECONDS = 60;
const LONGEST_BLOCK_SECONDS = 3600;

/** Token buckets in the database, so several workers share one limit. */
@Injectable()
export class RateBuckets {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  keyOf(adapter: CarrierAdapter, accountId: string): string {
    return adapter.meta.rateLimit.scope === 'CARRIER'
      ? `carrier:${adapter.code}`
      : `account:${accountId}`;
  }

  /** Takes a token, or returns the time when it makes sense to ask again. */
  async take(key: string, limit: RateLimit): Promise<{ taken: true } | { retryAt: Date }> {
    const now = this.clock.now();
    await this.prisma.$executeRaw`
      INSERT INTO rate_bucket (key, tokens, refilled_at)
      VALUES (${key}, ${limit.capacity}::float8, ${now}::timestamptz)
      ON CONFLICT (key) DO NOTHING`;
    const taken = await this.prisma.$queryRaw<unknown[]>`
      WITH filled AS (
        SELECT key, LEAST(${limit.capacity}::float8,
                 tokens + GREATEST(0, EXTRACT(EPOCH FROM ${now}::timestamptz - refilled_at))::float8
                          * ${limit.refillPerSecond}::float8) AS tokens
          FROM rate_bucket WHERE key = ${key} FOR UPDATE)
      UPDATE rate_bucket b
         SET tokens = filled.tokens - 1, refilled_at = ${now}::timestamptz
        FROM filled
       WHERE b.key = filled.key AND filled.tokens >= 1
         AND (b.blocked_until IS NULL OR b.blocked_until <= ${now}::timestamptz)
      RETURNING b.tokens`;
    if (taken.length > 0) return { taken: true };

    const bucket = await this.prisma.rateBucket.findUniqueOrThrow({ where: { key } });
    if (bucket.blockedUntil && bucket.blockedUntil > now) return { retryAt: bucket.blockedUntil };
    const missing = Math.max(0, 1 - bucket.tokens);
    return { retryAt: addSeconds(bucket.refilledAt, missing / limit.refillPerSecond) };
  }

  /** Stops calls after the carrier answered 429. Returns the end of the pause. */
  async block(key: string, retryAfterSeconds: number | undefined): Promise<Date> {
    const seconds = Math.min(retryAfterSeconds ?? DEFAULT_BLOCK_SECONDS, LONGEST_BLOCK_SECONDS);
    const blockedUntil = addSeconds(this.clock.now(), seconds);
    await this.prisma.rateBucket.updateMany({ where: { key }, data: { blockedUntil } });
    return blockedUntil;
  }
}
