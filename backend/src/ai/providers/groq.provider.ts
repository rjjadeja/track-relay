import { z } from 'zod';
import { Completion, CompletionInput, LlmProvider, postJson, ProviderError } from '../provider.js';

const URL = 'https://api.groq.com/openai/v1/chat/completions';

const answerSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
  usage: z
    .object({ prompt_tokens: z.number(), completion_tokens: z.number() })
    .partial()
    .optional(),
});

export class GroqProvider implements LlmProvider {
  readonly name = 'groq';

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async complete(input: CompletionInput, signal: AbortSignal): Promise<Completion> {
    const answer = answerSchema.safeParse(
      await postJson(
        URL,
        { authorization: `Bearer ${this.apiKey}` },
        {
          model: this.model,
          temperature: 0,
          max_completion_tokens: input.maxOutputTokens,
          messages: [
            { role: 'system', content: input.system },
            { role: 'user', content: input.user },
          ],
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'answer', strict: true, schema: input.jsonSchema },
          },
        },
        signal,
      ),
    );
    if (!answer.success) throw new ProviderError('INVALID_RESPONSE', true);
    const { choices, usage } = answer.data;
    return {
      text: choices[0]!.message.content,
      promptTokens: usage?.prompt_tokens,
      completionTokens: usage?.completion_tokens,
    };
  }
}
