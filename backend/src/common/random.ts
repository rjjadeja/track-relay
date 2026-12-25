import { Injectable } from '@nestjs/common';
import { randomBytes, randomInt } from 'node:crypto';

/** The only source of randomness for keys, jitter and seeds, so that tests can fix it. */
export abstract class RandomSource {
  abstract bytes(length: number): Buffer;
  /** A number in [0, 1). */
  abstract fraction(): number;
  /** An integer from 0 up to and including `max`. */
  abstract integer(max: number): number;
}

@Injectable()
export class SystemRandom extends RandomSource {
  bytes(length: number): Buffer {
    return randomBytes(length);
  }

  fraction(): number {
    return Math.random();
  }

  integer(max: number): number {
    return randomInt(0, max + 1);
  }
}
