import { z } from 'zod';

const DEFAULT_MODELS = {
  gemini: 'gemini-3.5-flash-lite',
  groq: 'openai/gpt-oss-20b',
  ollama: 'llama3.2',
} as const;

const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const encryptionKey = z.string().transform((value, context) => {
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) {
    context.addIssue({ code: 'custom', message: 'must be 32 bytes in base64' });
    return z.NEVER;
  }
  return key;
});

const origin = z.url().transform((value) => new URL(value).origin);

const list = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item !== ''),
  );

const positive = (fallback: number) => z.coerce.number().int().min(1).default(fallback);

const schema = z
  .object({
    NODE_ENV: z.string().default('development'),
    DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'must be a PostgreSQL URL'),
    JWT_SECRET: z.string().min(32, 'must have at least 32 characters'),
    APP_ENCRYPTION_KEY: encryptionKey,
    APP_ENCRYPTION_KEY_PREVIOUS: encryptionKey.optional(),
    PORT: positive(8082),
    PUBLIC_API_URL: origin.default('http://localhost:8082'),
    PUBLIC_WEB_URL: origin.default('http://localhost:5182'),
    CORS_ALLOWED_ORIGINS: list,
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
    CLIENT_IP_HEADER: z.string().default(''),
    DEMO_MODE: flag,
    DEMO_EMAIL: z.email().toLowerCase().default('demo@trackrelay.example'),
    DEMO_PASSWORD: z.string().min(10).max(128).default('demo-track-relay'),
    LLM_PROVIDER: z.enum(['gemini', 'groq', 'ollama']).default('gemini'),
    LLM_API_KEY: z.string().default(''),
    LLM_MODEL: z.string().optional(),
    OLLAMA_BASE_URL: z.url().default('http://localhost:11434'),
    AI_MAX_REQUESTS_PER_MINUTE: positive(4),
    AI_MAX_REQUESTS_PER_DAY: positive(200),
    WEBHOOK_RETRY_DELAYS_SECONDS: z
      .string()
      .regex(/^\d+(,\d+)*$/, 'must be whole seconds separated by commas')
      .default('0,30,120,600,1800,7200,21600,43200')
      .transform((value) => value.split(',').map(Number)),
    WEBHOOK_ALLOWED_HOSTS: list,
    ALLOW_LOCAL_WEBHOOKS: flag,
    API_GUARDIAN_ENABLED: flag,
    API_GUARDIAN_URL: z.url().optional(),
    API_GUARDIAN_KEY: z.string().optional(),
    SCHEDULER_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
  })
  .superRefine((env, context) => {
    for (const name of ['API_GUARDIAN_URL', 'API_GUARDIAN_KEY'] as const) {
      if (env.API_GUARDIAN_ENABLED && !env[name]) {
        context.addIssue({
          code: 'custom',
          path: [name],
          message: 'is required when API_GUARDIAN_ENABLED is true',
        });
      }
    }
    if (
      env.WEBHOOK_ALLOWED_HOSTS.length > 0 &&
      env.NODE_ENV === 'production' &&
      !env.ALLOW_LOCAL_WEBHOOKS
    ) {
      context.addIssue({
        code: 'custom',
        path: ['WEBHOOK_ALLOWED_HOSTS'],
        message: 'is for local tests and cannot be used in production',
      });
    }
  })
  .transform((env) => ({
    databaseUrl: env.DATABASE_URL,
    jwtSecret: env.JWT_SECRET,
    encryptionKey: env.APP_ENCRYPTION_KEY,
    previousEncryptionKey: env.APP_ENCRYPTION_KEY_PREVIOUS,
    port: env.PORT,
    publicApiUrl: env.PUBLIC_API_URL,
    publicWebUrl: env.PUBLIC_WEB_URL,
    corsAllowedOrigins:
      env.CORS_ALLOWED_ORIGINS.length > 0 ? env.CORS_ALLOWED_ORIGINS : [env.PUBLIC_WEB_URL],
    trustProxyHops: env.TRUST_PROXY_HOPS,
    clientIpHeader: env.CLIENT_IP_HEADER,
    demoMode: env.DEMO_MODE,
    demoEmail: env.DEMO_EMAIL,
    demoPassword: env.DEMO_PASSWORD,
    llm: {
      provider: env.LLM_PROVIDER,
      apiKey: env.LLM_API_KEY,
      model: env.LLM_MODEL || DEFAULT_MODELS[env.LLM_PROVIDER],
      ollamaBaseUrl: env.OLLAMA_BASE_URL,
      maxRequestsPerMinute: env.AI_MAX_REQUESTS_PER_MINUTE,
      maxRequestsPerDay: env.AI_MAX_REQUESTS_PER_DAY,
    },
    webhookRetryDelays: env.WEBHOOK_RETRY_DELAYS_SECONDS,
    webhookAllowedHosts: env.WEBHOOK_ALLOWED_HOSTS,
    apiGuardian: env.API_GUARDIAN_ENABLED
      ? { url: env.API_GUARDIAN_URL, key: env.API_GUARDIAN_KEY }
      : undefined,
    schedulerEnabled: env.SCHEDULER_ENABLED,
    logLevel: env.LOG_LEVEL,
  }));

export type AppConfig = z.output<typeof schema>;

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  // An empty value in an env file means "not set".
  const present = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  const result = schema.safeParse(present);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid configuration. ${problems.join('; ')}`);
  }
  return result.data;
}
