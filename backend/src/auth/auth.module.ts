import { Module } from '@nestjs/common';
import { ApiKeysModule } from '../api-keys/api-keys.module.js';
import { CredentialsMiddleware } from '../http/credentials.middleware.js';
import { TenantsModule } from '../tenants/tenants.module.js';
import { AccessTokens } from './access-tokens.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { AuthenticationService } from './authentication.service.js';
import { SessionsService } from './sessions.service.js';

@Module({
  imports: [ApiKeysModule, TenantsModule],
  controllers: [AuthController],
  providers: [
    AccessTokens,
    AuthenticationService,
    AuthService,
    SessionsService,
    CredentialsMiddleware,
  ],
  exports: [CredentialsMiddleware],
})
export class AuthModule {}
