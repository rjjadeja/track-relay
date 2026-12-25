import { z } from 'zod';
import { Completion, CompletionInput, LlmProvider, postJson, ProviderError } from '../provider.js';

const answerSchema = z.object({
  message: z.object({ content: z.string() }),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional(),
});

export class OllamaProvider implements LlmProvider {
  readonly name = 'ollama';

  constructor(
    private readonly baseUrl: string,
    private readonly model: string,
  ) {}

  async complete(input: CompletionInput, signal: AbortSignal): Promise<Completion> {
    const answer = answerSchema.safeParse(
      await postJson(
        new URL('/api/chat', this.baseUrl).href,
        {},
        {
          model: this.model,
          stream: false,
          format: input.jsonSchema,
          options: { temperature: 0, num_predict: input.maxOutputTokens },
          messages: [
            { role: 'system', content: input.system },
            { role: 'user', content: input.user },
          ],
        },
        signal,
      ),
    );
    if (!answer.success) throw new ProviderError('INVALID_RESPONSE', true);
    const { message, prompt_eval_count: promptTokens, eval_count: completionTokens } = answer.data;
    return { text: message.content, promptTokens, completionTokens };
  }
}
