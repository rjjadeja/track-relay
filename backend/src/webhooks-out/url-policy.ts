import { Inject, Injectable } from '@nestjs/common';
import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { ProblemException } from '../common/problem.js';
import { isPublicAddress } from './addresses.js';

const MAX_URL_LENGTH = 2048;
const INTERNAL_HOST = /(^|\.)(localhost|local|internal|onion)$/;

@Injectable()
export class DnsResolver {
  resolve(host: string): Promise<LookupAddress[]> {
    return lookup(host, { all: true, verbatim: true });
  }
}

/** Decides which URLs a tenant may use as webhook target. */
@Injectable()
export class WebhookUrlPolicy {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly dns: DnsResolver,
  ) {}

  /** Exceptions that come from the configuration and never from a tenant. */
  isTrusted(url: URL): boolean {
    return (
      this.isTestReceiver(url) ||
      this.config.webhookAllowedHosts.includes(`${url.hostname}:${url.port || defaultPort(url)}`)
    );
  }

  /**
   * The test receiver is part of this server, so its messages do not leave the machine. Over the
   * public address they would count as visits, and a host that sleeps when idle never would.
   */
  addressOf(url: URL): URL {
    if (!this.isTestReceiver(url)) return url;
    return new URL(url.pathname + url.search, `http://127.0.0.1:${this.config.port}`);
  }

  private isTestReceiver(url: URL): boolean {
    return url.href.startsWith(`${this.config.publicApiUrl}/api/v1/test-receiver/`);
  }

  /** Checks a URL before it is saved and returns its normal form. */
  async validate(input: string): Promise<string> {
    const url = URL.canParse(input) ? new URL(input) : undefined;
    if (!url || !['http:', 'https:'].includes(url.protocol)) throw rejected('It is not a web URL.');
    if (url.username !== '' || url.password !== '' || input.includes('#')) {
      throw rejected('It must not contain a user name, a password or a fragment.');
    }
    if (url.href.length > MAX_URL_LENGTH) throw rejected('It is too long.');
    if (this.isTrusted(url)) return url.href;
    if (url.protocol !== 'https:') throw rejected('It must use https.');
    if (url.port !== '') throw rejected('It must use port 443.');
    await this.assertPublicHost(url);
    return url.href;
  }

  private async assertPublicHost(url: URL): Promise<void> {
    const host = hostOf(url);
    if (INTERNAL_HOST.test(host)) throw rejected('The host is internal.');
    const addresses = isIP(host) ? [host] : await this.resolve(host);
    if (addresses.length === 0) throw rejected('The host name cannot be resolved.');
    if (!addresses.every(isPublicAddress)) throw rejected('The host is not a public address.');
  }

  private async resolve(host: string): Promise<string[]> {
    try {
      return (await this.dns.resolve(host)).map(({ address }) => address);
    } catch {
      return [];
    }
  }
}

/** The host without the brackets of IPv6 and without a final dot. */
export function hostOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
}

function defaultPort(url: URL): string {
  return url.protocol === 'https:' ? '443' : '80';
}

function rejected(reason: string): ProblemException {
  return new ProblemException('webhook-url-rejected', `The webhook URL is not allowed. ${reason}`);
}
