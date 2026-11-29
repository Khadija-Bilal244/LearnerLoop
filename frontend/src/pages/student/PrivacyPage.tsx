import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, CameraOff, LogOut } from 'lucide-react';
import { studyService } from '@/services/study';
import { learnService } from '@/services/learn';
import { enrollmentKey, useEnrollment } from '@/hooks/useEnrollment';
import {
  Button,
  ErrorState,
  Field,
  Modal,
  Notice,
  PageHeader,
  PageLoader,
  Panel,
  Textarea,
} from '@/components/ui';
import { useToast } from '@/context/ToastContext';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';

function Toggle({
  on,
  label,
  busy,
  onChange,
}: {
  on: boolean;
  label: string;
  busy?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={busy}
      onClick={() => onChange(!on)}
      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${on ? 'bg-high' : 'bg-rule'}`}
    >
      <span
        className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-6' : 'translate-x-1'}`}
      />
    </button>
  );
}

export default function PrivacyPage() {
  const e = useEnrollment();
  const settings = useQuery({ queryKey: ['me-settings'], queryFn: learnService.settings });
  const qc = useQueryClient();
  const toast = useToast();
  const [withdrawing, setWithdrawing] = useState(false);
  const [reason, setReason] = useState('');

  const practiceCam = useMutation({
    mutationFn: (v: boolean) => learnService.updateSettings({ practiceWebcam: v }),
    onSuccess: (s) => {
      qc.setQueryData(['me-settings'], s);
      toast(
        s.practiceWebcam
          ? 'Webcam estimation is on for practice.'
          : 'Webcam estimation is off for practice.',
      );
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  const withdraw = useMutation({
    mutationFn: () => studyService.withdraw(reason || undefined),
    onSuccess: (en) => {
      qc.setQueryData(enrollmentKey, en);
      qc.invalidateQueries({ queryKey: ['learn-overview'] });
      setWithdrawing(false);
      toast('You have withdrawn from the study.');
    },
  });

  if (e.isLoading || settings.isLoading) return <PageLoader />;
  if (e.error) return <ErrorState message={errorMessage(e.error)} onRetry={() => e.refetch()} />;
  const en = e.data;
  const c = en?.consent;
  const studyActive = en && !['complete', 'withdrawn'].includes(en.stage);

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Privacy and settings" description="Changes take effect immediately." />

      <Panel title="What's recorded">
        <ul className="list-disc space-y-1.5 pl-5 text-ink-soft">
          <li>Your answers, response times and the skill estimates computed from them.</li>
          <li>Tutor conversations during practice.</li>
          <li>
            If webcam estimation is on: an engagement estimate, its confidence and an image-quality
            flag for each check. Never images or video.
          </li>
          <li>
            Study records, if you join one, use a pseudonymous ID and are kept separate from
            everyday practice.
          </li>
        </ul>
      </Panel>

      <Panel title="Webcam estimation during practice">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            {settings.data?.practiceWebcam ? (
              <Camera className="mt-0.5 h-5 w-5 text-high" />
            ) : (
              <CameraOff className="mt-0.5 h-5 w-5 text-ink-muted" />
            )}
            <p className="text-ink-soft">
              Optional. When on, a few still frames are checked every few seconds and discarded, and
              you see a short engagement note at the end of each session.
            </p>
          </div>
          <Toggle
            on={!!settings.data?.practiceWebcam}
            label="Webcam estimation during practice"
            busy={practiceCam.isPending}
            onChange={(v) => practiceCam.mutate(v)}
          />
        </div>
      </Panel>

      {en && (
        <Panel title="Study participation" description={en.studyTitle}>
          {c && studyActive && (
            <div className="flex items-start justify-between gap-4 border-b border-rule pb-5">
              <div className="flex items-start gap-3">
                <Camera className="mt-0.5 h-5 w-5 shrink-0 text-high" aria-hidden />
                <div>
                  <div className="font-bold">Webcam estimation in the study: required</div>
                  <div className="max-w-md text-sm text-ink-muted">
                    Part of your study consent ({formatDateTime(c.consentedAt)}). The camera runs during
                    the study practice session only. To stop it, withdraw from the study below.
                  </div>
                </div>
              </div>
            </div>
          )}
          <div className={c && studyActive ? 'pt-5' : ''}>
            {en.stage === 'withdrawn' ? (
              <p className="text-ink-muted">
                You withdrew on {formatDateTime(c?.withdrawnAt)}. To ask for your study records to
                be deleted, email the study team.
              </p>
            ) : en.stage === 'complete' ? (
              <p className="text-ink-muted">
                You completed this study on {formatDateTime(en.posttestSubmittedAt)}. Thank you.
              </p>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-4">
                <p className="max-w-md text-ink-soft">
                  Withdrawing stops all study data collection. There's no penalty, you don't need a
                  reason, and your everyday practice is unaffected.
                </p>
                <Button
                  variant="danger"
                  icon={<LogOut className="h-4 w-4" />}
                  onClick={() => setWithdrawing(true)}
                >
                  Withdraw from study
                </Button>
              </div>
            )}
          </div>
        </Panel>
      )}

      <Modal
        open={withdrawing}
        onClose={() => setWithdrawing(false)}
        title="Withdraw from the study?"
        description="You won't be able to continue the study session or tests afterwards. Everyday practice stays available."
        footer={
          <>
            <Button variant="secondary" onClick={() => setWithdrawing(false)}>
              Stay in the study
            </Button>
            <Button variant="danger" loading={withdraw.isPending} onClick={() => withdraw.mutate()}>
              Withdraw
            </Button>
          </>
        }
      >
        <Field label="Reason" optional>
          {(p) => (
            <Textarea
              {...p}
              value={reason}
              onChange={(ev) => setReason(ev.target.value)}
              maxLength={500}
            />
          )}
        </Field>
        {withdraw.error && (
          <Notice tone="low" className="mt-3">
            {errorMessage(withdraw.error)}
          </Notice>
        )}
      </Modal>
    </div>
  );
}
