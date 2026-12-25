import { ApiError } from './errors';
import { ServerStatus, SLOW_FIRST_ANSWER_MS } from './serverStatus';

// The same default as the content security policy in vite.config.ts.
export const API_ORIGIN = (import.meta.env.VITE_API_URL ?? 'http://localhost:8082').replace(
  /\/+$/,
  '',
);
export const API_BASE = `${API_ORIGIN}/api/v1`;

/** An answer can get lost on the way. Without a limit the request would wait for ever. */
const ANSWER_LIMIT_MS = 30_000;

const GATEWAY_STATUSES = new Set([502, 503, 504]);

function isJson(response: Response): boolean {
  return (response.headers.get('Content-Type') ?? '').includes('json');
}

/** A proxy or a starting host answers with an error page instead of the API's own JSON. */
function isServerAsleep(response: Response): boolean {
  if (GATEWAY_STATUSES.has(response.status)) return true;
  return response.status !== 204 && !isJson(response);
}

export const serverStatus = new ServerStatus(async (signal) => {
  const response = await fetch(`${API_ORIGIN}/health`, { signal });
  return response.ok && isJson(response);
});

/** Reads can be repeated, and so can a token refresh, which the API tolerates for 10 seconds. */
function canRepeat(request: Request): boolean {
  return request.method === 'GET' || request.url.endsWith('/auth/refresh');
}

async function attempt(request: Request): Promise<Response | null> {
  try {
    const limit = AbortSignal.timeout(ANSWER_LIMIT_MS);
    const response = await fetch(request, { signal: AbortSignal.any([request.signal, limit]) });
    return isServerAsleep(response) ? null : response;
  } catch (error) {
    if (request.signal.aborted) throw error;
    // A gateway error page has no CORS headers, so the browser reports it as a network error.
    return null;
  }
}

/** Sends a request and, when the server is asleep, waits for it to wake up. */
export async function transport(request: Request): Promise<Response> {
  const copy = request.clone();
  const slowTimer =
    serverStatus.get().state === 'unknown'
      ? setTimeout(() => {
          serverStatus.markWaking();
        }, SLOW_FIRST_ANSWER_MS)
      : undefined;

  const first = await attempt(request).finally(() => {
    clearTimeout(slowTimer);
  });
  if (first) {
    serverStatus.markReady();
    return first;
  }

  serverStatus.markWaking();
  const awake = await serverStatus.settled();
  if (awake && canRepeat(copy)) {
    const second = await attempt(copy);
    if (second) return second;
  }
  if (awake && !canRepeat(copy)) {
    throw new ApiError({
      status: 0,
      code: 'server-starting',
      title: 'The server was starting',
      detail: 'The server was asleep and is ready now. Please try that again.',
    });
  }
  throw new ApiError({
    status: 0,
    code: 'network',
    title: 'The server could not be reached',
    detail: 'The server did not answer. Try again in a moment.',
  });
}
