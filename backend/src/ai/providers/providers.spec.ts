import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import nock from 'nock';
import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { testConfig } from '../../../test/support/env.js';
import { createProvider } from '../ai.module.js';
import type { LlmProvider } from '../provider.js';

const INPUT = {
  system: 'Classify.',
  user: '{"a":1}',
  jsonSchema: { type: 'object' },
  maxOutputTokens: 50,
};
const provider = (env: Record<string, string | undefined>): LlmProvider =>
  createProvider(testConfig(env))!;
const ask = (target: LlmProvider, signal = AbortSignal.timeout(5000)) =>
  target.complete(INPUT, signal);

beforeAll(() => nock.disableNetConnect());
// Files of the same worker share the patched http module.
afterAll(() => {
  nock.enableNetConnect();
  nock.restore();
});
afterEach(() => {
  expect(nock.pendingMocks()).toEqual([]);
  nock.cleanAll();
});

const CASES = [
  {
    name: 'gemini',
    env: { LLM_PROVIDER: 'gemini', LLM_API_KEY: 'key-1', LLM_MODEL: 'model-1' },
    scope: () =>
      nock('https://generativelanguage.googleapis.com')
        .matchHeader('x-goog-api-key', 'key-1')
        .post(
          '/v1beta/models/model-1:generateContent',
          (body: { generationConfig: object }) =>
            JSON.stringify(body).includes('Classify.') &&
            'responseJsonSchema' in body.generationConfig,
        ),
    answer: {
      candidates: [{ content: { parts: [{ text: '{"b":' }, { text: '2}' }] } }],
      usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3 },
    },
  },
  {
    name: 'groq',
    env: { LLM_PROVIDER: 'groq', LLM_API_KEY: 'key-1', LLM_MODEL: 'model-1' },
    scope: () =>
      nock('https://api.groq.com')
        .matchHeader('authorization', 'Bearer key-1')
        .post('/openai/v1/chat/completions', (body: { model: string }) => body.model === 'model-1'),
    answer: {
      choices: [{ message: { content: '{"b":2}' } }],
      usage: { prompt_tokens: 7, completion_tokens: 3 },
    },
  },
  {
    name: 'ollama',
    env: { LLM_PROVIDER: 'ollama', LLM_MODEL: 'model-1', OLLAMA_BASE_URL: 'http://models:11434' },
    scope: () =>
      nock('http://models:11434').post(
        '/api/chat',
        (body: { stream: boolean; format: object }) => !body.stream && 'type' in body.format,
      ),
    answer: { message: { content: '{"b":2}' }, prompt_eval_count: 7, eval_count: 3 },
  },
];

describe.each(CASES)('AC-15.3 $name', ({ name, env, scope, answer }) => {
  it('sends the question and reads the answer', async () => {
    scope().reply(200, answer);
    const target = provider(env);
    expect(target.name).toBe(name);
    expect(await ask(target)).toEqual({ text: '{"b":2}', promptTokens: 7, completionTokens: 3 });
  });

  it('names the reason of a failure', async () => {
    const failures = [
      [429, {}, 'HTTP_429', false],
      [500, {}, 'HTTP_ERROR', true],
      [400, {}, 'HTTP_ERROR', false],
      [200, 'no json', 'INVALID_RESPONSE', true],
      [200, {}, 'INVALID_RESPONSE', true],
    ] as const;
    for (const [status, body, code, mayRetry] of failures) {
      scope().reply(status, body);
      await expect(ask(provider(env))).rejects.toMatchObject({ code, mayRetry });
    }
    scope().replyWithError('reset');
    await expect(ask(provider(env))).rejects.toMatchObject({ code: 'HTTP_ERROR', mayRetry: true });
  });
});

it('AC-15.3 stops waiting when the time is over', async () => {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  nock.enableNetConnect('127.0.0.1');
  const silent = provider({
    LLM_PROVIDER: 'ollama',
    OLLAMA_BASE_URL: `http://127.0.0.1:${port}`,
  });
  await expect(ask(silent, AbortSignal.timeout(50))).rejects.toMatchObject({ code: 'TIMEOUT' });
  server.close();
});

describe('without a key', () => {
  it('there is no provider, except for a local one', () => {
    expect(createProvider(testConfig({ LLM_PROVIDER: 'gemini' }))).toBeNull();
    expect(createProvider(testConfig({ LLM_PROVIDER: 'ollama' }))).not.toBeNull();
  });
});
