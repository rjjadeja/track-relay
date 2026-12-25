const PROBLEMS = {
  'validation-failed': [400, 'Validation failed'],
  'invalid-cursor': [400, 'Invalid cursor'],
  'malformed-body': [400, 'Malformed body'],
  unauthenticated: [401, 'Authentication required'],
  'invalid-credentials': [401, 'Invalid credentials'],
  'token-expired': [401, 'Access token expired'],
  'invalid-signature': [401, 'Invalid signature'],
  forbidden: [403, 'Forbidden'],
  'demo-restricted': [403, 'Not available in the demo'],
  'not-found': [404, 'Not found'],
  'unknown-carrier': [422, 'Unknown carrier'],
  'carrier-undetermined': [422, 'Carrier could not be determined'],
  'carrier-not-configured': [409, 'Carrier not configured'],
  'carrier-not-available': [409, 'Carrier not available'],
  'carrier-managed': [409, 'Carrier account is managed'],
  'email-taken': [409, 'Email already in use'],
  'webhook-url-rejected': [422, 'Webhook URL rejected'],
  'quota-exceeded': [409, 'Quota exceeded'],
  'delivery-in-flight': [409, 'Delivery in progress'],
  'endpoint-inactive': [409, 'Endpoint inactive'],
  'last-owner': [409, 'Last owner'],
  'payload-too-large': [413, 'Payload too large'],
  'unsupported-media-type': [415, 'Unsupported media type'],
  'rate-limited': [429, 'Too many requests'],
  'refresh-cooldown': [429, 'Refresh requested too soon'],
  'internal-error': [500, 'Internal error'],
  'service-unavailable': [503, 'Service unavailable'],
} as const satisfies Record<string, readonly [number, string]>;

export type ProblemCode = keyof typeof PROBLEMS;

export interface FieldError {
  path: string;
  code: string;
  message: string;
}

export interface ProblemExtras {
  errors?: FieldError[];
  candidates?: unknown[];
}

export interface ProblemDocument extends ProblemExtras {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  code: ProblemCode;
  requestId: string;
}

export class ProblemException extends Error {
  readonly status: number;

  constructor(
    readonly code: ProblemCode,
    readonly detail?: string,
    readonly extras: ProblemExtras = {},
    readonly retryAfterSeconds?: number,
  ) {
    super(detail ?? code);
    this.status = PROBLEMS[code][0];
  }

  toDocument(requestId: string, instance?: string): ProblemDocument {
    return {
      type: `/problems/${this.code}`,
      title: PROBLEMS[this.code][1],
      status: this.status,
      ...(this.detail === undefined ? {} : { detail: this.detail }),
      ...(instance === undefined ? {} : { instance }),
      code: this.code,
      requestId,
      ...this.extras,
    };
  }
}

export function notFound(what = 'The resource'): ProblemException {
  return new ProblemException('not-found', `${what} does not exist.`);
}

export function fieldProblem(path: string, code: string, message: string): ProblemException {
  return new ProblemException('validation-failed', '1 field is invalid.', {
    errors: [{ path, code, message }],
  });
}

const SECRET_PATHS = [
  /^(\/api\/v1\/hooks\/[^/]+\/)[^/]+/,
  /^(\/api\/v1\/test-receiver\/)(?!messages$)[^/]+/,
];

/** The request path without its query and without keys that are part of the path. */
export function safePath(url: string): string {
  const path = url.split('?')[0]!;
  return SECRET_PATHS.reduce((value, pattern) => value.replace(pattern, '$1[redacted]'), path);
}
