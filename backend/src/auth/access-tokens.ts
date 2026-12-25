import { Inject, Injectable } from '@nestjs/common';
import { errors, jwtVerify, SignJWT } from 'jose';
import { Clock } from '../common/clock.js';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { ProblemException } from '../common/problem.js';

const ISSUER = 'track-relay';
const AUDIENCE = 'track-relay-dashboard';
export const ACCESS_TOKEN_SECONDS = 900;

@Injectable()
export class AccessTokens {
  private readonly key: Uint8Array;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly clock: Clock,
  ) {
    this.key = new TextEncoder().encode(config.jwtSecret);
  }

  issue(userId: string, tenantId: string): Promise<string> {
    const now = Math.floor(this.clock.now().getTime() / 1000);
    return new SignJWT({ tid: tenantId })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(now + ACCESS_TOKEN_SECONDS)
      .sign(this.key);
  }

  async verify(token: string): Promise<{ userId: string; tenantId: string }> {
    try {
      const { payload } = await jwtVerify<{ tid: string }>(token, this.key, {
        algorithms: ['HS256'],
        issuer: ISSUER,
        audience: AUDIENCE,
        requiredClaims: ['sub', 'tid', 'exp'],
        currentDate: this.clock.now(),
      });
      return { userId: payload.sub!, tenantId: payload.tid };
    } catch (error) {
      if (error instanceof errors.JWTExpired) {
        throw new ProblemException('token-expired', 'The access token has expired.');
      }
      throw new ProblemException('unauthenticated', 'The credential is not valid.');
    }
  }
}
