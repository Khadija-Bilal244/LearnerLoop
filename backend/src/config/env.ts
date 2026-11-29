import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGO_URL: z.string().default('mongodb://127.0.0.1:27017/learnerloop'),
  /** Secret used to sign session JWTs. Must be long and random in production. */
  JWT_SECRET: z.string().min(16).default('dev-only-secret-change-me-please'),
  SESSION_DAYS: z.coerce.number().int().positive().default(7),
  /** Comma-separated list of allowed browser origins (the frontend). */
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  /** Set to "true" when served over HTTPS so cookies are marked Secure. */
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  API_PREFIX: z.string().default('/api/v1'),

  /** FastAPI DKT service. Empty = not configured; the API falls back to a labelled heuristic. */
  DKT_URL: z.string().optional().default(''),
  /** FastAPI engagement service. Empty = not configured; webcam windows return 503. */
  ENGAGEMENT_URL: z.string().optional().default(''),
  ML_TIMEOUT_MS: z.coerce.number().int().positive().default(4000),

  /**
   * Tutor provider:
   *  gemini     Google Gemini API (free tier, key from https://aistudio.google.com/apikey)  [default]
   *  groq       Groq (free tier, key from https://console.groq.com/keys), OpenAI-compatible
   *  openai     any OpenAI-compatible endpoint (OpenRouter, a local Ollama, ...): set TUTOR_BASE_URL
   *  anthropic  Claude Messages API
   *  scripted   built-in replies, no external calls
   * Without a key the API falls back to scripted replies and reports the tutor as degraded.
   */
  TUTOR_PROVIDER: z.enum(['gemini', 'groq', 'openai', 'anthropic', 'scripted']).default('gemini'),
  TUTOR_API_KEY: z.string().optional().default(''),
  /** Model id; empty = provider default (gemini-3.5-flash-lite, llama-3.3-70b-versatile, claude-haiku-5-5). */
  TUTOR_MODEL: z.string().optional().default(''),
  /** Override the provider's base URL (required for "openai"). */
  TUTOR_BASE_URL: z.string().optional().default(''),
  TUTOR_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  /** Deprecated alias for TUTOR_API_KEY with TUTOR_PROVIDER=anthropic. */
  ANTHROPIC_API_KEY: z.string().optional().default(''),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}
export const env = parsed.data;

if (env.NODE_ENV === 'production' && env.JWT_SECRET.startsWith('dev-only')) {
  console.error('JWT_SECRET must be set to a long random value in production.');
  process.exit(1);
}

export const corsOrigins = env.CORS_ORIGINS.split(',')
  .map((s) => s.trim())
  .filter(Boolean);
