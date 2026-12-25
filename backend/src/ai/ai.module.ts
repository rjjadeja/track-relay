import { Module } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../common/config.js';
import { AiSweep } from './ai-sweep.service.js';
import { LLM_PROVIDER, LlmGateway } from './llm-gateway.service.js';
import type { LlmProvider } from './provider.js';
import { GeminiProvider } from './providers/gemini.provider.js';
import { GroqProvider } from './providers/groq.provider.js';
import { OllamaProvider } from './providers/ollama.provider.js';

/** `null` means fallback mode: nothing is called and pending work waits. */
export function createProvider({ llm }: Pick<AppConfig, 'llm'>): LlmProvider | null {
  if (llm.provider === 'ollama') return new OllamaProvider(llm.ollamaBaseUrl, llm.model);
  if (llm.apiKey === '') return null;
  return llm.provider === 'gemini'
    ? new GeminiProvider(llm.apiKey, llm.model)
    : new GroqProvider(llm.apiKey, llm.model);
}

@Module({
  providers: [
    { provide: LLM_PROVIDER, useFactory: createProvider, inject: [APP_CONFIG] },
    LlmGateway,
    AiSweep,
  ],
  exports: [LlmGateway, AiSweep],
})
export class AiModule {}
