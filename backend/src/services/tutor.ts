/**
 * AI tutor (report Section 5.6). Runs only on the server. Guides without giving the answer:
 * the prompt forbids it, and every reply is checked for the stored answer before it is shown.
 */
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import type { Question, TutorIntent } from '../types/contract.js';

export interface TutorContext {
  intent: TutorIntent;
  message: string;
  question?: Question;
  skillName?: string;
  mastery: number;
  lowBelow: number;
  lastAnswer?: string;
  history: { role: 'student' | 'tutor'; content: string }[];
}

const INTENT_GOAL: Record<TutorIntent, string> = {
  hint: 'Give one short hint that points to the next step. Do not do the step for them.',
  explain: 'Explain the underlying idea in simple words with a tiny example that uses different numbers.',
  example:
    'Show a fully worked example of the same kind of problem with DIFFERENT numbers, then invite them to try theirs.',
  clarify:
    'Help them see what went wrong in their last attempt by asking about or pointing to the step that is usually missed.',
  alternative: 'Explain the idea a different way, e.g. with a picture, number line or real-life comparison.',
  practice:
    'Give one short practice question of the same kind (different numbers) and ask them to send their answer.',
};

export function systemPrompt(ctx: TutorContext): string {
  const level =
    ctx.mastery < ctx.lowBelow
      ? 'still building this skill: use very small steps and simple words'
      : 'fairly confident: you can be brief and add a stretch idea';
  return [
    "You are LearnerLoop's maths tutor for school students (ages about 11 to 15).",
    'Be warm, clear and brief (at most 120 words). Use plain text, no LaTeX.',
    'NEVER state the final answer to the current question, never confirm or reject a specific answer value,',
    'and never solve the current question all the way. If asked for the answer, say you will help them get there.',
    `The student is ${level}.`,
    ctx.skillName ? `Skill: ${ctx.skillName}.` : '',
    ctx.question ? `Current question: "${ctx.question.text}".` : 'There is no active question.',
    ctx.lastAnswer ? `Their last answer to it was: ${ctx.lastAnswer}.` : '',
    `Task: ${INTENT_GOAL[ctx.intent]}`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** Text of the correct answer as a student would see it. */
export function answerText(q: Question): string {
  if (q.type === 'mcq') return q.options?.find((o) => o.id === q.correctAnswer)?.text ?? '';
  return q.correctAnswer ?? '';
}

/** True when the reply appears to give away the answer to the active question. */
export function leaksAnswer(reply: string, q?: Question): boolean {
  if (!q) return false;
  const ans = answerText(q).trim();
  if (!ans) return false;
  const esc = ans.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const text = reply.replace(/\s+/g, ' ');
  if (ans.length >= 2 && new RegExp(`(^|[^\\w./])${esc}(?![\\w/]|\\.\\d)`).test(text)) return true;
  // Short answers (e.g. "7"): only flag explicit statements of the result.
  return (
    new RegExp(`(answer|result|x)\\s*(is|=|equals)\\s*${esc}(?![\\w/]|\\.\\d)`, 'i').test(text) ||
    new RegExp(`=\\s*${esc}\\s*[.!]?\\s*$`).test(text)
  );
}

export const SAFE_REPLY =
  "Let's work it out together rather than me giving the answer. Look at the first step: what is the question asking you to find, and which numbers do you need for it? Try that step and tell me what you get.";

function scripted(ctx: TutorContext): string {
  const topic = ctx.question ? 'this question' : 'this skill';
  const low = ctx.mastery < ctx.lowBelow;
  switch (ctx.intent) {
    case 'hint':
      return `Here's a nudge for ${topic}: work out what it is really asking, then do one step at a time. ${low ? 'Try writing each step on paper before you answer.' : 'Check whether writing the numbers in another form makes it easier.'}`;
    case 'example':
      return 'Worked example with different numbers: solve 3x + 4 = 19. 1) Subtract 4 from both sides: 3x = 15. 2) Divide both sides by 3: x = 5. 3) Check: 3 x 5 + 4 = 19. Now try the same steps on your question.';
    case 'clarify':
      return 'Compare your working with the explanation one step at a time. The most common slips are doing operations in the wrong order, or changing only one part of a fraction or an equation.';
    case 'alternative':
      return 'Another way to see it: draw it. A bar split into equal parts for fractions, a number line for integers, or a quick sketch for geometry often shows the idea more clearly than symbols.';
    case 'practice':
      return 'Practice: simplify 12/16, then explain in one sentence why your answer equals 12/16. Send me your answer and your reason.';
    default:
      return low
        ? `Let's start from the idea behind ${topic}. Break it into the smallest step you're sure about, then build up. Tell me which step feels unclear.`
        : 'The key idea: whatever you do to one side (or one part), do to the other so the value stays the same. For a stretch, think about why that rule always works.';
  }
}

// ------------------------------------------------------------ providers
type Provider = 'gemini' | 'groq' | 'openai' | 'anthropic';

const DEFAULTS: Record<Provider, { base: string; model: string }> = {
  gemini: { base: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-3.5-flash-lite' },
  groq: { base: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  openai: { base: '', model: '' },
  anthropic: { base: 'https://api.anthropic.com/v1', model: 'claude-haiku-5-5' },
};

/** The provider actually in use, or null for scripted replies. */
export function activeProvider(): { provider: Provider; key: string; base: string; model: string } | null {
  const p = env.TUTOR_PROVIDER;
  if (p === 'scripted') return null;
  const key = env.TUTOR_API_KEY || (p === 'anthropic' ? env.ANTHROPIC_API_KEY : '');
  const base = (env.TUTOR_BASE_URL || DEFAULTS[p].base).replace(/\/$/, '');
  const model = env.TUTOR_MODEL || DEFAULTS[p].model;
  // A local OpenAI-compatible server (e.g. Ollama) may not need a key.
  if (!base || !model || (!key && p !== 'openai')) return null;
  return { provider: p, key, base, model };
}

/** Last N turns as alternating user/assistant messages that start with the student. */
function conversation(ctx: TutorContext) {
  const msgs = [
    ...ctx.history
      .slice(-6)
      .map((m) => ({ role: m.role === 'student' ? 'user' : 'assistant', content: m.content })),
    { role: 'user', content: ctx.message.slice(0, 1000) },
  ];
  const merged: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of msgs) {
    const last = merged[merged.length - 1];
    if (last && last.role === m.role) last.content += `\n${m.content}`;
    else merged.push({ role: m.role as 'user' | 'assistant', content: m.content });
  }
  while (merged.length && merged[0].role !== 'user') merged.shift();
  return merged;
}

async function post(url: string, headers: Record<string, string>, body: unknown) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(env.TUTOR_TIMEOUT_MS),
  });
  if (!r.ok) {
    const detail = (await r.text().catch(() => '')).slice(0, 300);
    throw new Error(
      `Tutor provider answered ${r.status}${r.status === 429 ? ' (rate limit or free quota reached)' : ''}: ${detail}`,
    );
  }
  return r.json() as Promise<unknown>;
}

async function callProvider(
  ctx: TutorContext,
  p: NonNullable<ReturnType<typeof activeProvider>>,
): Promise<string> {
  const system = systemPrompt(ctx);
  const turns = conversation(ctx);
  let text = '';
  if (p.provider === 'gemini') {
    const body = (await post(
      `${p.base}/models/${encodeURIComponent(p.model)}:generateContent`,
      { 'x-goog-api-key': p.key },
      {
        systemInstruction: { parts: [{ text: system }] },
        contents: turns.map((t) => ({
          role: t.role === 'user' ? 'user' : 'model',
          parts: [{ text: t.content }],
        })),
        generationConfig: { temperature: 0.4, maxOutputTokens: 1024 },
      },
    )) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
    text = (body.candidates?.[0]?.content?.parts ?? [])
      .filter((x) => !x.thought)
      .map((x) => x.text ?? '')
      .join('');
  } else if (p.provider === 'anthropic') {
    const body = (await post(
      `${p.base}/messages`,
      { 'x-api-key': p.key, 'anthropic-version': '2023-06-01' },
      { model: p.model, max_tokens: 400, system, messages: turns },
    )) as { content?: { type: string; text?: string }[] };
    text = (body.content ?? [])
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('\n');
  } else {
    // Groq and any other OpenAI-compatible chat completions endpoint.
    const body = (await post(
      `${p.base}/chat/completions`,
      p.key ? { authorization: `Bearer ${p.key}` } : {},
      {
        model: p.model,
        temperature: 0.4,
        max_tokens: 400,
        messages: [{ role: 'system', content: system }, ...turns],
      },
    )) as { choices?: { message?: { content?: string } }[] };
    text = body.choices?.[0]?.message?.content ?? '';
  }
  text = text.trim();
  if (!text) throw new Error('Tutor provider returned no text');
  return text;
}

/** Outcome of the most recent provider call, shown on the admin health page. */
let lastCall: { ok: boolean; at: string; latencyMs: number; error?: string } | null = null;

/** Returns the reply to show and whether the provider's text was replaced by the leakage filter. */
export async function tutorReply(
  ctx: TutorContext,
): Promise<{ content: string; filtered: boolean; source: string }> {
  const p = activeProvider();
  let content: string;
  let source = 'scripted';
  if (p) {
    const t = Date.now();
    try {
      content = await callProvider(ctx, p);
      source = `${p.provider}:${p.model}`;
      lastCall = { ok: true, at: new Date().toISOString(), latencyMs: Date.now() - t };
    } catch (err) {
      logger.warn({ err: String(err) }, 'Tutor provider failed; using scripted reply');
      lastCall = {
        ok: false,
        at: new Date().toISOString(),
        latencyMs: Date.now() - t,
        error: String(err).slice(0, 200),
      };
      content = scripted(ctx);
    }
  } else {
    content = scripted(ctx);
  }
  if (leaksAnswer(content, ctx.question)) return { content: SAFE_REPLY, filtered: true, source };
  return { content, filtered: false, source };
}

export function tutorProviderInfo(): {
  status: 'up' | 'degraded' | 'down';
  version: string;
  latencyMs: number | null;
  detail?: string;
} {
  if (env.TUTOR_PROVIDER === 'scripted')
    return {
      status: 'up',
      version: 'scripted',
      latencyMs: null,
      detail: 'Built-in scripted replies (no external provider).',
    };
  const p = activeProvider();
  if (!p)
    return {
      status: 'degraded',
      version: `${env.TUTOR_PROVIDER} (not configured)`,
      latencyMs: null,
      detail: `Set TUTOR_API_KEY${env.TUTOR_PROVIDER === 'openai' ? ' and TUTOR_BASE_URL' : ''} for ${env.TUTOR_PROVIDER}; using scripted replies until then.`,
    };
  const version = `${p.provider}:${p.model}`;
  if (!lastCall)
    return { status: 'up', version, latencyMs: null, detail: 'Configured; no tutor requests yet.' };
  return lastCall.ok
    ? { status: 'up', version, latencyMs: lastCall.latencyMs, detail: `Last reply ${lastCall.at}.` }
    : {
        status: 'degraded',
        version,
        latencyMs: lastCall.latencyMs,
        detail: `Last request failed (${lastCall.error}); students got scripted replies.`,
      };
}
