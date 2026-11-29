import { useState, type RefObject } from 'react';
import { Camera, CameraOff, Eye, EyeOff, Pause, Play } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { CameraStatus } from '@/hooks/useWebcamEngagement';
import { Button } from '@/components/ui';
import { cx } from '@/lib/format';
import type { EngagementPrediction } from '@/types';

const QUALITY_HINT: Partial<Record<EngagementPrediction['quality'], string>> = {
  no_face: "Your face wasn't visible in the last check. That's fine; it's just skipped.",
  poor_quality: 'The last image was too dark or blurry and was skipped.',
  low_confidence: 'The last check was uncertain and was skipped.',
};

/**
 * Shows camera state only. The engagement estimate itself is deliberately not shown to
 * the participant during the session, so feedback can't change the behaviour being measured.
 */
export function CameraWidget({
  consented,
  status,
  videoRef,
  last,
  error,
  intervalSec,
  onStart,
  onPause,
  required = false,
}: {
  /** Study sessions: the webcam is part of the protocol, starts by itself and cannot be paused. */
  required?: boolean;
  consented: boolean;
  status: CameraStatus;
  videoRef: RefObject<HTMLVideoElement>;
  last: EngagementPrediction | null;
  error: string | null;
  intervalSec: number;
  onStart: () => void;
  onPause: () => void;
}) {
  const [preview, setPreview] = useState(true);

  if (!consented)
    return (
      <div className="flex items-start gap-3 rounded-md border border-rule bg-sheet p-3 text-sm text-ink-muted">
        <CameraOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>
          Webcam estimation is off.{' '}
          <Link to="/learn/privacy" className="font-bold text-pen hover:underline">
            Change
          </Link>
        </span>
      </div>
    );

  const live = status === 'active';
  return (
    <div className="rounded-md border border-rule bg-sheet p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-bold">
          <span
            className={cx(
              'h-2.5 w-2.5 rounded-full',
              live ? 'live-dot bg-high' : status === 'requesting' ? 'bg-mid' : 'bg-ink-muted/40',
            )}
            aria-hidden
          />
          {
            {
              off: 'Camera not started',
              requesting: 'Waiting for permission…',
              active: 'Camera on',
              paused: 'Camera paused',
              denied: 'Camera blocked',
              unavailable: 'No camera found',
              interrupted: 'Camera disconnected',
            }[status]
          }
        </div>
        <div className="flex gap-1">
          {live && required && (
            <span className="rounded bg-ink/5 px-1.5 py-0.5 text-xs font-bold text-ink-muted">
              Required in this study
            </span>
          )}
          {live && (
            <>
              <button
                className="rounded p-1.5 text-ink-muted hover:bg-ink/5"
                onClick={() => setPreview((p) => !p)}
                aria-label={preview ? 'Hide preview' : 'Show preview'}
                title={preview ? 'Hide preview' : 'Show preview'}
              >
                {preview ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
              {!required && (
                <button
                  className="rounded p-1.5 text-ink-muted hover:bg-ink/5"
                  onClick={onPause}
                  aria-label="Pause camera"
                  title="Pause camera"
                >
                  <Pause className="h-4 w-4" />
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* The video element stays mounted so the stream can attach; hidden when preview is off. */}
      <video
        ref={videoRef}
        muted
        playsInline
        aria-hidden
        className={cx(
          'mt-2 aspect-[4/3] max-h-44 w-full -scale-x-100 rounded bg-ink object-cover lg:max-h-none',
          !(live && preview) && 'hidden',
        )}
      />

      {live && (
        <p className="mt-2 text-xs text-ink-muted">
          A few still frames are checked every {intervalSec}s, then discarded. No video is recorded.
        </p>
      )}
      {live && last && QUALITY_HINT[last.quality] && (
        <p className="mt-1.5 text-xs text-ink-soft">{QUALITY_HINT[last.quality]}</p>
      )}
      {error && <p className="mt-1.5 text-xs text-low">{error}</p>}

      {(status === 'off' || status === 'paused' || status === 'interrupted') && (
        <div className="mt-2">
          <p className="mb-2 text-xs text-ink-muted">
            {status === 'off'
              ? required
                ? 'The webcam is part of this study. Your browser will ask for permission.'
                : 'You agreed to webcam estimation. Your browser will ask for permission.'
              : required
                ? 'The webcam is required in this study; please turn it back on.'
                : 'Learning continues either way.'}
          </p>
          <Button
            size="sm"
            variant="secondary"
            icon={status === 'off' ? <Camera className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            onClick={onStart}
          >
            {status === 'off' ? 'Start camera' : 'Resume camera'}
          </Button>
        </div>
      )}
      {status === 'denied' && (
        <p className="mt-2 text-xs text-ink-muted">
          {required
            ? "Camera access was blocked in your browser, but this study needs it. Allow camera access in your browser's site settings and reload. Until then, these checks are recorded as missing."
            : "Camera access was blocked in your browser. Learning continues without it. To try again, allow camera access in your browser's site settings and reload."}
        </p>
      )}
      {status === 'unavailable' && (
        <p className="mt-2 text-xs text-ink-muted">
          Learning continues without engagement estimation.
        </p>
      )}
    </div>
  );
}
