import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, SendHorizontal } from 'lucide-react';
import { sessionService } from '@/services/session';
import { Button, Notice, Spinner } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { cx } from '@/lib/format';
import type { TutorIntent, TutorMessage, TutorQuota } from '@/types';

const INTENTS: { intent: TutorIntent; label: string; prompt: string }[] = [
  { intent: 'hint', label: 'Give me a hint', prompt: 'Can I have a hint for this question?' },
  {
    intent: 'explain',
    label: 'Explain the idea',
    prompt: 'Can you explain the concept behind this?',
  },
  { intent: 'example', label: 'Show an example', prompt: 'Can you show me a worked example?' },
  { intent: 'clarify', label: 'Why was I wrong?', prompt: 'Why was my last answer incorrect?' },
  {
    intent: 'alternative',
    label: 'Explain differently',
    prompt: 'Can you explain it a different way?',
  },
  { intent: 'practice', label: 'Practise with me', prompt: 'Give me a short practice question.' },
];

export function TutorPanel({
  sessionId,
  questionId,
  enabled,
  answered,
}: {
  sessionId: string;
  questionId?: string;
  enabled: boolean;
  answered: boolean;
}) {
  const qc = useQueryClient();
  const key = ['tutor', sessionId];
  const history = useQuery({
    queryKey: key,
    queryFn: () => sessionService.tutorHistory(sessionId),
    enabled,
  });
  const [text, setText] = useState('');
  const [pending, setPending] = useState<TutorMessage | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const ask = useMutation({
    mutationFn: (v: { intent: TutorIntent; message: string }) =>
      sessionService.askTutor(sessionId, { ...v, questionId }),
    onMutate: (v) => {
      setPending({
        id: 'pending',
        role: 'student',
        content: v.message,
        intent: v.intent,
        createdAt: new Date().toISOString(),
      });
    },
    onSuccess: ({ reply, quota }, v) => {
      qc.setQueryData<{ messages: TutorMessage[]; quota: TutorQuota }>(key, (old) => {
        const prev = (old?.messages ?? []).filter((m) => m.id !== reply.id);
        return {
          messages: [
            ...prev,
            {
              id: `s-${reply.id}`,
              role: 'student',
              content: v.message,
              intent: v.intent,
              createdAt: new Date().toISOString(),
            },
            reply,
          ],
          quota,
        };
      });
      setText('');
    },
    onSettled: () => setPending(null),
  });

  const messages = [...(history.data?.messages ?? []), ...(pending ? [pending] : [])];
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' });
  }, [messages.length]);

  if (!enabled) return <Notice>The tutor is switched off for this study session.</Notice>;

  const quota = history.data?.quota;
  const exhausted = quota ? quota.used >= quota.limit : false;
  const busy = ask.isPending;
  const send = (intent: TutorIntent, message: string) => {
    if (!message.trim() || busy || exhausted) return;
    ask.mutate({ intent, message: message.trim() });
  };

  return (
    <div className="flex h-full min-h-[420px] flex-col">
      <div ref={scroller} className="flex-1 space-y-3 overflow-y-auto pr-1" aria-live="polite">
        {history.isLoading && <Spinner label="Loading conversation" />}
        {!history.isLoading && messages.length === 0 && (
          <div className="rounded-md bg-paper p-4 text-sm text-ink-soft">
            <Bot className="mb-2 h-5 w-5 text-pen" aria-hidden />
            Ask for a hint, an explanation or a worked example. The tutor won't just give you the
            answer, and asking for help doesn't change your skill estimate.
          </div>
        )}
        {messages.map((m) => (
          <div
            key={m.id}
            className={cx('flex', m.role === 'student' ? 'justify-end' : 'justify-start')}
          >
            <div
              className={cx(
                'max-w-[88%] whitespace-pre-wrap rounded-lg px-3.5 py-2.5 text-[15px]',
                m.role === 'student'
                  ? 'rounded-br-sm bg-pen text-white'
                  : 'rounded-bl-sm border border-rule bg-sheet',
                m.id === 'pending' && 'opacity-70',
              )}
            >
              {m.content}
            </div>
          </div>
        ))}
        {busy && (
          <div className="flex justify-start">
            <div className="rounded-lg border border-rule bg-sheet px-3.5 py-2.5">
              <Spinner label="Tutor is thinking" />
            </div>
          </div>
        )}
      </div>

      {ask.error && (
        <Notice tone="low" className="mt-3">
          {errorMessage(ask.error)}{' '}
          {!exhausted && (
            <button className="font-bold underline" onClick={() => ask.reset()}>
              Dismiss
            </button>
          )}
        </Notice>
      )}

      <div className="mt-3 flex flex-wrap gap-1.5">
        {INTENTS.filter((i) => i.intent !== 'clarify' || answered).map((i) => (
          <button
            key={i.intent}
            disabled={busy || exhausted}
            onClick={() => send(i.intent, i.prompt)}
            className="rounded-full border border-rule bg-sheet px-3 py-1 text-sm text-ink-soft hover:border-pen hover:text-pen disabled:opacity-50"
          >
            {i.label}
          </button>
        ))}
      </div>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send('explain', text);
        }}
      >
        <label htmlFor="tutor-input" className="sr-only">
          Message the tutor
        </label>
        <input
          id="tutor-input"
          className="input"
          placeholder={exhausted ? 'No tutor requests left this session' : 'Ask the tutor…'}
          value={text}
          maxLength={500}
          disabled={busy || exhausted}
          onChange={(e) => setText(e.target.value)}
        />
        <Button
          type="submit"
          aria-label="Send"
          disabled={!text.trim() || busy || exhausted}
          className="px-3"
        >
          <SendHorizontal className="h-4 w-4" />
        </Button>
      </form>
      {quota && (
        <p className="mt-1.5 text-xs text-ink-muted">
          {quota.limit - quota.used} of {quota.limit} requests left this session
        </p>
      )}
    </div>
  );
}
