import { z } from 'zod';
import { Completion, CompletionInput, LlmProvider, postJson, ProviderError } from '../provider.js';

const API = 'https://generativelanguage.googleapis.com/v1beta/models';

const answerSchema = z.object({
  candidates: z
    .array(z.object({ content: z.object({ parts: z.array(z.object({ text: z.string() })) }) }))
    .min(1),
  usageMetadata: z
    .object({ promptTokenCount: z.number(), candidatesTokenCount: z.number() })
    .partial()
    .optional(),
});

export class GeminiProvider implements LlmProvider {
  readonly name = 'gemini';

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async complete(input: CompletionInput, signal: AbortSignal): Promise<Completion> {
    const answer = answerSchema.safeParse(
      await postJson(
        `${API}/${encodeURIComponent(this.model)}:generateContent`,
        { 'x-goog-api-key': this.apiKey },
        {
          systemInstruction: { parts: [{ text: input.system }] },
          contents: [{ role: 'user', parts: [{ text: input.user }] }],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: input.maxOutputTokens,
            responseMimeType: 'application/json',
            responseJsonSchema: input.jsonSchema,
          },
        },
        signal,
      ),
    );
    if (!answer.success) throw new ProviderError('INVALID_RESPONSE', true);
    const { candidates, usageMetadata } = answer.data;
    return {
      text: candidates[0]!.content.parts.map((part) => part.text).join(''),
      promptTokens: usageMetadata?.promptTokenCount,
      completionTokens: usageMetadata?.candidatesTokenCount,
    };
  }
}
