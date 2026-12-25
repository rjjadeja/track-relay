import { describe, expect, it } from '@jest/globals';
import { FakeClock } from '../../test/support/fakes.js';
import { RateLimiter } from './rate-limiter.js';

describe('AC-26.3 rate limiter', () => {
  it('counts per key in windows of 60 seconds', () => {
    const clock = new FakeClock();
    const limiter = new RateLimiter(clock);
    expect(limiter.consume('a', 2)).toEqual({
      allowed: true,
      limit: 2,
      remaining: 1,
      resetSeconds: 60,
    });
    clock.advance(20.5);
    expect(limiter.consume('a', 2)).toMatchObject({
      allowed: true,
      remaining: 0,
      resetSeconds: 40,
    });
    expect(limiter.consume('a', 2)).toMatchObject({ allowed: false, remaining: 0 });
    expect(limiter.consume('b', 2)).toMatchObject({ allowed: true });
    clock.advance(39.5);
    expect(limiter.consume('a', 2)).toMatchObject({ allowed: true, remaining: 1 });
  });

  it('forgets ended windows', () => {
    const clock = new FakeClock();
    const limiter = new RateLimiter(clock);
    for (let index = 0; index < 10_000; index += 1) limiter.consume(`key-${index}`, 1);
    clock.advance(60);
    expect(limiter.consume('key-0', 1).allowed).toBe(true);
    expect(limiter.consume('another', 1).allowed).toBe(true);
  });
});
