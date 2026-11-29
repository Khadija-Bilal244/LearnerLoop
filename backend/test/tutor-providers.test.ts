/** Wire-format tests for the tutor providers against a local stub server (no real API calls). */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Question } from '../src/types/contract.js';

type Seen = {
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
};
let server: Server;
let base = '';
let seen: Seen[] = [];
let reply: (url: string) => { status: number; body: unknown } = () => ({ status: 200, body: {} });

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      seen.push({ url: req.url ?? '', headers: req.headers, body: raw ? JSON.parse(raw) : {} });
      const r = reply(req.url ?? '');
      res.writeHead(r.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(r.body));
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

const question: Question = {
  id: 'q1',
  courseId: 'c1',
  topicId: 't1',
  skillId: 'sk47',
  type: 'numeric',
  text: 'Write 3/5 as a decimal.',
  correctAnswer: '0.6',
  difficulty: 1,
  version: 1,
  status: 'published',
  pool: 'practice',
  isDemo: false,
  updatedAt: '',
};
const ctx = {
  intent: 'hint' as const,
  message: 'I am stuck',
  question,
  skillName: 'Converting fractions',
  mastery: 0.3,
  lowBelow: 0.5,
  history: [
    { role: 'tutor' as const, content: 'Welcome!' },
    { role: 'student' as const, content: 'hi' },
    { role: 'tutor' as const, content: 'What do you need?' },
  ],
};

async function load(envs: Record<string, string>) {
  vi.resetModules();
  for (const k of ['TUTOR_PROVIDER', 'TUTOR_API_KEY', 'TUTOR_MODEL', 'TUTOR_BASE_URL']) delete process.env[k];
  Object.assign(process.env, envs);
  seen = [];
  return import('../src/services/tutor.js');
}

describe('tutor providers', () => {
  it('gemini: generateContent with key header, system instruction and alternating turns', async () => {
    reply = () => ({
      status: 200,
      body: { candidates: [{ content: { parts: [{ text: 'Divide the top by the bottom.' }] } }] },
    });
    const t = await load({ TUTOR_PROVIDER: 'gemini', TUTOR_API_KEY: 'g-key', TUTOR_BASE_URL: base });
    const out = await t.tutorReply(ctx);
    expect(out).toEqual({
      content: 'Divide the top by the bottom.',
      filtered: false,
      source: 'gemini:gemini-3.5-flash-lite',
    });
    const r = seen[0];
    expect(r.url).toBe('/models/gemini-3.5-flash-lite:generateContent');
    expect(r.headers['x-goog-api-key']).toBe('g-key');
    expect(JSON.stringify(r.body.systemInstruction)).toContain('NEVER state the final answer');
    const contents = r.body.contents as { role: string }[];
    expect(contents[0].role).toBe('user');
    expect(contents.map((c) => c.role)).toEqual(['user', 'model', 'user']);
    expect(t.tutorProviderInfo().status).toBe('up');
  });

  it('groq: OpenAI-compatible chat completions with bearer key and default model', async () => {
    reply = () => ({ status: 200, body: { choices: [{ message: { content: 'What is 3 divided by 5?' } }] } });
    const t = await load({ TUTOR_PROVIDER: 'groq', TUTOR_API_KEY: 'gq-key', TUTOR_BASE_URL: base });
    const out = await t.tutorReply(ctx);
    expect(out.content).toBe('What is 3 divided by 5?');
    expect(out.source).toBe('groq:llama-3.3-70b-versatile');
    expect(seen[0].url).toBe('/chat/completions');
    expect(seen[0].headers.authorization).toBe('Bearer gq-key');
    const msgs = seen[0].body.messages as { role: string }[];
    expect(msgs[0].role).toBe('system');
    expect(msgs[1].role).toBe('user');
  });

  it('openai-compatible without a key (local server) and custom model', async () => {
    reply = () => ({ status: 200, body: { choices: [{ message: { content: 'Try a bar model.' } }] } });
    const t = await load({ TUTOR_PROVIDER: 'openai', TUTOR_BASE_URL: base, TUTOR_MODEL: 'llama3.2' });
    const out = await t.tutorReply(ctx);
    expect(out.source).toBe('openai:llama3.2');
    expect(seen[0].headers.authorization).toBeUndefined();
  });

  it('replaces a provider reply that gives the answer away', async () => {
    reply = () => ({
      status: 200,
      body: { candidates: [{ content: { parts: [{ text: 'The answer is 0.6.' }] } }] },
    });
    const t = await load({ TUTOR_PROVIDER: 'gemini', TUTOR_API_KEY: 'k', TUTOR_BASE_URL: base });
    const out = await t.tutorReply(ctx);
    expect(out.filtered).toBe(true);
    expect(out.content).toBe(t.SAFE_REPLY);
  });

  it('falls back to scripted replies on quota errors and reports degraded health', async () => {
    reply = () => ({ status: 429, body: { error: { message: 'Resource exhausted' } } });
    const t = await load({ TUTOR_PROVIDER: 'gemini', TUTOR_API_KEY: 'k', TUTOR_BASE_URL: base });
    const out = await t.tutorReply(ctx);
    expect(out.source).toBe('scripted');
    expect(out.content.length).toBeGreaterThan(20);
    const h = t.tutorProviderInfo();
    expect(h.status).toBe('degraded');
    expect(h.detail).toMatch(/429/);
  });

  it('without a key uses scripted replies and says what to set', async () => {
    const t = await load({ TUTOR_PROVIDER: 'gemini' });
    const out = await t.tutorReply(ctx);
    expect(out.source).toBe('scripted');
    expect(seen).toHaveLength(0);
    expect(t.tutorProviderInfo()).toMatchObject({ status: 'degraded' });
    expect(t.tutorProviderInfo().detail).toMatch(/TUTOR_API_KEY/);
  });
});
