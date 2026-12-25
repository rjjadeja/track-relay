export type ProviderErrorCode = 'TIMEOUT' | 'HTTP_429' | 'HTTP_ERROR' | 'INVALID_RESPONSE';

export class ProviderError extends Error {
  constructor(
    readonly code: ProviderErrorCode,
    /** A 5xx or a lost connection may pass, a 4xx will not. */
    readonly mayRetry: boolean,
  ) {
    super(code);
  }
}

export interface Completion {
  text: string;
  promptTokens?: number;
  completionTokens?: number;
}

export interface CompletionInput {
  system: string;
  user: string;
  jsonSchema: object;
  maxOutputTokens: number;
}

export interface LlmProvider {
  readonly name: 'gemini' | 'groq' | 'ollama';
  complete(input: CompletionInput, signal: AbortSignal): Promise<Completion>;
}

/** Posts JSON to a provider and maps failures to the codes of the request log. */
export async function postJson(
  url: string,
  headers: Record<string, string>,
  body: object,
  signal: AbortSignal,
): Promise<unknown> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    });
    text = await response.text();
  } catch {
    throw new ProviderError(signal.aborted ? 'TIMEOUT' : 'HTTP_ERROR', true);
  }
  if (response.ok) return parseAnswer(text);
  if (response.status === 429) throw new ProviderError('HTTP_429', false);
  throw new ProviderError('HTTP_ERROR', response.status >= 500);
}

function parseAnswer(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderError('INVALID_RESPONSE', true);
  }
}
