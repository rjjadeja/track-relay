import type { CarrierCandidate, FieldError, Problem, ProblemCode } from './types';

/** Codes of the contract, plus the cases where no problem document arrived. */
export type ErrorCode = ProblemCode | 'network' | 'server-starting' | 'unexpected-response';

interface ApiErrorInit {
  status: number;
  code: ErrorCode;
  title: string;
  detail?: string | undefined;
  requestId?: string | undefined;
  errors?: FieldError[] | undefined;
  candidates?: CarrierCandidate[] | undefined;
  retryAfterSeconds?: number | undefined;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly title: string;
  readonly detail: string;
  readonly requestId: string | undefined;
  readonly errors: FieldError[];
  readonly candidates: CarrierCandidate[];
  readonly retryAfterSeconds: number | undefined;

  constructor(init: ApiErrorInit) {
    super(init.detail ?? init.title);
    this.name = 'ApiError';
    this.status = init.status;
    this.code = init.code;
    this.title = init.title;
    this.detail = init.detail ?? init.title;
    this.requestId = init.requestId;
    this.errors = init.errors ?? [];
    this.candidates = init.candidates ?? [];
    this.retryAfterSeconds = init.retryAfterSeconds;
  }
}

function isProblem(value: unknown): value is Problem {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Problem).code === 'string' &&
    typeof (value as Problem).title === 'string'
  );
}

function parseRetryAfter(value: string | null): number | undefined {
  if (value === null) return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds) : undefined;
}

export function errorFromResponse(response: Response, body: unknown): ApiError {
  const requestId = response.headers.get('X-Request-Id') ?? undefined;
  if (!isProblem(body)) {
    return new ApiError({
      status: response.status,
      code: 'unexpected-response',
      title: 'The server sent an answer this page does not understand',
      requestId,
    });
  }
  return new ApiError({
    status: response.status,
    code: body.code,
    title: body.title,
    detail: body.detail,
    requestId: body.requestId || requestId,
    errors: body.errors,
    candidates: body.candidates,
    retryAfterSeconds: parseRetryAfter(response.headers.get('Retry-After')),
  });
}

export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  return new ApiError({
    status: 0,
    code: 'network',
    title: 'The server could not be reached',
    detail: 'Check your connection and try again.',
  });
}
