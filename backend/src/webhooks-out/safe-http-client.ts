import { Injectable } from '@nestjs/common';
import { LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP, LookupFunction } from 'node:net';
import { isPublicAddress } from './addresses.js';
import { DnsResolver, hostOf, WebhookUrlPolicy } from './url-policy.js';

const TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 64 * 1024;
const EXCERPT_LENGTH = 500;

export type SendError =
  | 'TIMEOUT'
  | 'DNS_FAILURE'
  | 'CONNECTION_FAILED'
  | 'TLS_ERROR'
  | 'BLOCKED_ADDRESS'
  | 'REDIRECT_NOT_FOLLOWED'
  | 'HTTP_STATUS';

export interface SendResult {
  responseCode?: number;
  error?: SendError;
  excerpt?: string;
  retryAfterSeconds?: number;
}

class BlockedAddressError extends Error {}

/** Posts to URLs that tenants chose, without reaching internal systems. */
@Injectable()
export class SafeHttpClient {
  constructor(
    private readonly policy: WebhookUrlPolicy,
    private readonly dns: DnsResolver,
  ) {}

  async post(target: string, headers: Record<string, string>, body: string): Promise<SendResult> {
    const url = new URL(target);
    const trusted = this.policy.isTrusted(url);
    const host = hostOf(url);
    // No name is looked up for an address, so it is checked here.
    if (!trusted && (url.protocol !== 'https:' || (isIP(host) && !isPublicAddress(host)))) {
      return { error: 'BLOCKED_ADDRESS' };
    }
    try {
      return await this.send(
        this.policy.addressOf(url),
        headers,
        body,
        trusted ? undefined : this.checkedLookup(),
      );
    } catch (error) {
      return { error: classify(error) };
    }
  }

  private send(
    url: URL,
    headers: Record<string, string>,
    body: string,
    lookup: LookupFunction | undefined,
  ): Promise<SendResult> {
    const client = url.protocol === 'https:' ? https : http;
    // An own agent ignores proxy settings of the environment and shares no connections.
    const agent = new client.Agent({ keepAlive: false });
    const payload = Buffer.from(body, 'utf8');
    return new Promise((resolve, reject) => {
      const request = client.request(
        url,
        {
          method: 'POST',
          agent,
          lookup,
          headers: { ...headers, 'content-length': payload.length },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
        (response) => {
          readExcerpt(response).then((excerpt) => {
            request.destroy();
            resolve(interpret(response, excerpt));
          }, reject);
        },
      );
      request.on('error', reject);
      request.end(payload);
    });
  }

  /** Hands exactly the checked addresses to the socket, so a second lookup cannot differ. */
  private checkedLookup(): LookupFunction {
    return (hostname, options, callback) => {
      this.dns.resolve(hostname).then(
        (addresses) => {
          if (
            addresses.length === 0 ||
            !addresses.every(({ address }) => isPublicAddress(address))
          ) {
            callback(new BlockedAddressError('The address is not public.'), []);
          } else if (options.all) {
            callback(null, addresses);
          } else {
            const first: LookupAddress = addresses[0]!;
            callback(null, first.address, first.family);
          }
        },
        (error: NodeJS.ErrnoException) => callback(error, []),
      );
    };
  }
}

async function readExcerpt(response: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= MAX_RESPONSE_BYTES) break;
  }
  const text = Buffer.concat(chunks).toString('utf8').replaceAll('\u0000', '');
  return text.slice(0, EXCERPT_LENGTH);
}

function interpret(response: http.IncomingMessage, excerpt: string): SendResult {
  const responseCode = response.statusCode!;
  if (responseCode >= 200 && responseCode < 300) return { responseCode, excerpt };
  const isRedirect = responseCode >= 300 && responseCode < 400;
  const retryAfter = response.headers['retry-after'];
  return {
    responseCode,
    excerpt,
    error: isRedirect ? 'REDIRECT_NOT_FOLLOWED' : 'HTTP_STATUS',
    retryAfterSeconds:
      [429, 503].includes(responseCode) && retryAfter && /^\d+$/.test(retryAfter)
        ? Number(retryAfter)
        : undefined,
  };
}

function classify(error: unknown): SendError {
  if (error instanceof BlockedAddressError) return 'BLOCKED_ADDRESS';
  const { name, code = '' } = error as NodeJS.ErrnoException;
  if (name === 'AbortError' || name === 'TimeoutError' || code === 'ETIMEDOUT') return 'TIMEOUT';
  if (['ENOTFOUND', 'EAI_AGAIN', 'ENODATA'].includes(code)) return 'DNS_FAILURE';
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO|EPROTO/.test(code)) return 'TLS_ERROR';
  return 'CONNECTION_FAILED';
}
