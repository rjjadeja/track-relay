import createClient from 'openapi-fetch';
import { sessionStore } from '../auth/session';
import { errorFromResponse, toApiError } from './errors';
import type { paths } from './schema';
import { API_BASE, transport } from './transport';

const PUBLIC_PATH = /\/api\/v1\/(auth|public)\//;

function withToken(request: Request, token: string): Request {
  const copy = new Request(request);
  copy.headers.set('Authorization', `Bearer ${token}`);
  return copy;
}

async function problemCode(response: Response): Promise<string | undefined> {
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as { code?: string } | null;
  return body?.code;
}

/** Adds the access token and repeats a request once after an expired token was renewed. */
export async function authorizedFetch(request: Request): Promise<Response> {
  if (PUBLIC_PATH.test(request.url)) return transport(request);

  const repeat = request.clone();
  const token = sessionStore.token() ?? (await sessionStore.refresh());
  const response = await transport(withToken(request, token));
  if (response.status !== 401) return response;

  if ((await problemCode(response)) !== 'token-expired') {
    sessionStore.clear(true);
    return response;
  }
  const current = sessionStore.token();
  const renewed = current !== null && current !== token ? current : await sessionStore.refresh();
  return transport(withToken(repeat, renewed));
}

export const api = createClient<paths>({
  baseUrl: API_BASE,
  fetch: authorizedFetch,
  querySerializer: { array: { style: 'form', explode: false } },
});

interface Result<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

/** Turns the result object of the client into a value or a thrown ApiError. */
export async function unwrap<T>(call: Promise<Result<T>>): Promise<T> {
  let result: Result<T>;
  try {
    result = await call;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw toApiError(error);
  }
  if (!result.response.ok) throw errorFromResponse(result.response, result.error);
  return result.data as T;
}
