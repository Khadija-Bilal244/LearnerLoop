import { FlaskConical } from 'lucide-react';
import { env } from '@/lib/api';
import { resetDemo } from './resetDemo';

export function DemoBanner() {
  if (!env.useMock) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-ink px-4 py-1.5 text-center text-xs text-white">
      <FlaskConical className="h-3.5 w-3.5 text-marker" aria-hidden />
      <span>
        Demo mode: all data, mastery values, engagement predictions and model metrics are synthetic
        placeholders.
      </span>
      <button
        onClick={resetDemo}
        className="font-bold text-marker underline-offset-2 hover:underline"
      >
        Reset demo data
      </button>
    </div>
  );
}
