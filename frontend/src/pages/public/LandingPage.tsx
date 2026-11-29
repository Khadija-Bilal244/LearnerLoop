import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Camera, Check, ClipboardCheck, ShieldCheck, X } from 'lucide-react';
import { Logo } from '@/components/layout/Logo';
import { DemoBanner } from '@/components/layout/DemoBanner';
import { MasteryTrace } from '@/components/learning/MasteryTrace';

const SKILLS = [
  'Equivalent fractions',
  'Adding fractions',
  'Multiplying fractions',
  'Order of operations',
  'One-step equations',
  'Two-step equations',
];
// A short scripted trace: (skill index, correct?)
const SCRIPT: [number, boolean][] = [
  [0, true],
  [1, false],
  [0, true],
  [1, true],
  [3, true],
  [4, false],
  [3, true],
  [4, true],
  [5, false],
  [4, true],
  [1, true],
  [5, true],
];

function useScriptedTrace() {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStep(SCRIPT.length);
      return;
    }
    const t = window.setInterval(() => setStep((s) => (s >= SCRIPT.length ? 0 : s + 1)), 1100);
    return () => window.clearInterval(t);
  }, []);
  const p = SKILLS.map(() => 0.3);
  SCRIPT.slice(0, step).forEach(([i, ok]) => {
    p[i] = ok ? p[i] + 0.28 * (1 - p[i]) : p[i] - 0.18 * p[i];
    if (ok && i + 1 < p.length) p[i + 1] += 0.05 * (1 - p[i + 1]);
  });
  return {
    step,
    estimates: SKILLS.map((name, i) => ({
      skillId: String(i),
      skillName: name,
      probability: p[i],
    })),
    current: step > 0 ? String(SCRIPT[step - 1][0]) : undefined,
  };
}

export default function LandingPage() {
  const trace = useScriptedTrace();
  return (
    <div className="min-h-screen bg-sheet">
      <DemoBanner />
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <Logo />
        <nav className="flex items-center gap-2">
          <Link to="/login" className="rounded-md px-3 py-2 font-bold text-ink-soft hover:bg-ink/5">
            Sign in
          </Link>
          <Link
            to="/register"
            className="rounded-md bg-pen px-4 py-2 font-bold text-white hover:bg-pen-dark"
          >
            Start learning
          </Link>
        </nav>
      </header>

      <section className="graph-paper border-y border-rule">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-14 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:py-20">
          <div>
            <h1 className="max-w-xl text-[40px] font-extrabold leading-[1.05] sm:text-[54px]">
              Maths practice that keeps track of what you know.
            </h1>
            <p className="mt-5 max-w-lg text-lg text-ink-soft">
              LearnerLoop estimates your skill on 28 maths skills from your answers and picks what
              you should practise next, with an AI tutor on hand when you're stuck. It's also a
              research platform from FAST-NUCES Lahore studying how adaptive practice affects
              learning.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                to="/register"
                className="inline-flex h-12 items-center rounded-md bg-pen px-6 font-bold text-white hover:bg-pen-dark"
              >
                Start learning
              </Link>
              <Link
                to="/login"
                className="inline-flex h-12 items-center rounded-md border border-rule bg-sheet px-6 font-bold hover:border-ink-muted/60"
              >
                I already have an account
              </Link>
            </div>
          </div>

          <div className="panel p-5 shadow-lift">
            <div className="mb-4 flex items-baseline justify-between">
              <h2 className="text-base font-bold">Knowledge trace</h2>
              <span className="text-xs text-ink-muted">Illustration</span>
            </div>
            <MasteryTrace
              estimates={trace.estimates}
              highlightSkillId={trace.current}
              height={170}
            />
            <div className="mt-5 border-t border-rule pt-3">
              <div className="mb-1.5 text-xs text-ink-muted">Answers so far</div>
              <ol className="flex flex-wrap gap-1.5" aria-label="Answer history">
                {SCRIPT.slice(0, trace.step).map(([, ok], i) => (
                  <li
                    key={i}
                    className={`flex h-6 w-6 items-center justify-center rounded ${ok ? 'bg-high-soft text-high' : 'bg-low-soft text-low'}`}
                  >
                    {ok ? (
                      <Check className="h-3.5 w-3.5" aria-label="correct" />
                    ) : (
                      <X className="h-3.5 w-3.5" aria-label="incorrect" />
                    )}
                  </li>
                ))}
                {trace.step === 0 && (
                  <li className="text-xs text-ink-muted">Waiting for the first answer</li>
                )}
              </ol>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-16">
        <h2 className="text-[28px] font-extrabold">Six topics, 28 skills</h2>
        <ul className="mt-6 grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          {[
            [
              'Fractions, decimals and percentages',
              'Convert, compare and operate on fractions; percents of amounts.',
            ],
            [
              'Integers and number sense',
              'Ordering, the four operations with negatives, absolute value.',
            ],
            ['Ratios and proportional reasoning', 'Unit rates, proportions and similar figures.'],
            ['Algebra and patterns', 'One- and multi-step equations, exponents, sequences.'],
            [
              'Geometry and measurement',
              'Angles, trapezoids, circles and the Pythagorean theorem.',
            ],
            [
              'Data analysis and probability',
              'Tables, mean, median, box plots and simple probability.',
            ],
          ].map(([t, b]) => (
            <li key={t} className="rounded-panel border border-rule p-4">
              <h3 className="font-bold">{t}</h3>
              <p className="mt-1 text-sm text-ink-muted">{b}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-16">
        <h2 className="text-[28px] font-extrabold">If your class joins a study</h2>
        <p className="mt-2 max-w-2xl text-ink-soft">
          Joining is optional and needs a study code from your teacher. Your everyday practice
          carries on alongside it.
        </p>
        <ol className="mt-6 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
          {[
            [
              'Read and consent',
              'See what is collected and choose whether to switch on webcam estimation.',
            ],
            ['Pre-test', 'Six short questions so we know where you are starting from.'],
            ['Practice session', 'About 25 minutes of maths practice with an AI tutor on hand.'],
            ['Post-test', 'Six comparable questions. We look at the change, not your grade.'],
          ].map(([t, b], i) => (
            <li key={t} className="border-t-2 border-ink pt-3">
              <span className="font-display text-sm font-bold text-pen">Step {i + 1}</span>
              <h3 className="mt-1 text-lg font-bold">{t}</h3>
              <p className="mt-1 text-ink-muted">{b}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="border-t border-rule bg-paper">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-16 md:grid-cols-2">
          <div>
            <ClipboardCheck className="h-7 w-7 text-pen" aria-hidden />
            <h2 className="mt-3 text-2xl font-extrabold">What the study measures</h2>
            <p className="mt-3 text-ink-soft">
              Two things, analysed separately: how much your post-test score changes from your
              pre-test, and how much of the session a webcam model estimates you looked engaged. We
              do not assume either version of the platform wins.
            </p>
          </div>
          <div>
            <ShieldCheck className="h-7 w-7 text-high" aria-hidden />
            <h2 className="mt-3 text-2xl font-extrabold">Your camera stays your choice</h2>
            <ul className="mt-3 space-y-2 text-ink-soft">
              {[
                'Webcam estimation is optional and you can switch it off at any time.',
                'No video is recorded. Only an estimate, its confidence and a quality flag are saved.',
                'Estimates are never used for grading and cannot read your thoughts.',
              ].map((t) => (
                <li key={t} className="flex gap-2">
                  <Camera className="mt-1 h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <footer className="border-t border-rule">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-sm text-ink-muted">
          <Logo compact />
          <span>Final year project, FAST-NUCES Lahore, 2026–27</span>
        </div>
      </footer>
    </div>
  );
}
