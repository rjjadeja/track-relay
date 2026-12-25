import { Injectable } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { SecretBox, secretContext } from '../common/secret-box.js';
import type { WebhookEndpoint } from '../generated/prisma/client.js';

@Injectable()
export class EndpointSecrets {
  constructor(
    private readonly box: SecretBox,
    private readonly clock: Clock,
  ) {}

  seal(endpointId: string, secret: string): string {
    return this.box.encrypt(secret, secretContext.endpointSecret(endpointId));
  }

  /** The secrets that are valid now, newest first. */
  valid(endpoint: WebhookEndpoint): string[] {
    const context = secretContext.endpointSecret(endpoint.id);
    const secrets = [this.box.decrypt(endpoint.secretEnc, context)];
    const { previousSecretEnc, previousSecretExpiresAt } = endpoint;
    if (
      previousSecretEnc &&
      previousSecretExpiresAt &&
      previousSecretExpiresAt > this.clock.now()
    ) {
      secrets.push(this.box.decrypt(previousSecretEnc, context));
    }
    return secrets;
  }
}
