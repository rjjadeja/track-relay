import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { email, newPassword, text } from '../common/fields.js';
import { RateLimiter } from '../common/rate-limiter.js';
import { ValidBody } from '../common/validation.js';
import { Access, CurrentUser, Public } from '../http/access.js';
import { assertAllowed, LIMITS } from '../http/credentials.middleware.js';
import type { UserPrincipal } from '../http/request-context.js';
import { AuthService } from './auth.service.js';
import { SessionsService } from './sessions.service.js';

const existingPassword = z.string().min(1).max(128);

const signupSchema = z.strictObject({
  workspaceName: text(2, 120),
  name: text(2, 120),
  email,
  password: newPassword,
});
const loginSchema = z.strictObject({ email, password: existingPassword });
const refreshSchema = z.strictObject({ refreshToken: z.string().min(1).max(200) });
const changePasswordSchema = z.strictObject({ currentPassword: existingPassword, newPassword });

@Controller('api/v1')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
    private readonly limiter: RateLimiter,
  ) {}

  @Public()
  @Post('auth/signup')
  signup(@ValidBody(signupSchema) body: z.output<typeof signupSchema>) {
    return this.auth.signup(body);
  }

  @Public()
  @Post('auth/login')
  @HttpCode(200)
  login(@ValidBody(loginSchema) body: z.output<typeof loginSchema>) {
    assertAllowed(this.limiter.consume(`login:${body.email}`, LIMITS.loginPerEmail));
    return this.auth.login(body.email, body.password);
  }

  @Public()
  @Post('auth/demo')
  @HttpCode(200)
  demoLogin() {
    return this.auth.demoLogin();
  }

  @Public()
  @Post('auth/refresh')
  @HttpCode(200)
  refreshSession(@ValidBody(refreshSchema) body: z.output<typeof refreshSchema>) {
    return this.sessions.refresh(body.refreshToken);
  }

  @Public()
  @Post('auth/logout')
  @HttpCode(204)
  logout(@ValidBody(refreshSchema) body: z.output<typeof refreshSchema>) {
    return this.sessions.close(body.refreshToken);
  }

  @Access('VIEWER', null)
  @Get('me')
  getMe(@CurrentUser() caller: UserPrincipal) {
    return this.auth.me(caller);
  }

  @Access('VIEWER', null)
  @Post('me/password')
  @HttpCode(204)
  changePassword(
    @CurrentUser() caller: UserPrincipal,
    @ValidBody(changePasswordSchema) body: z.output<typeof changePasswordSchema>,
  ) {
    return this.auth.changePassword(caller, body.currentPassword, body.newPassword);
  }
}
