import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Camera, VideoOff } from 'lucide-react';
import { studyService } from '@/services/study';
import { enrollmentKey, useEnrollment } from '@/hooks/useEnrollment';
import { Button, Checkbox, ErrorState, Notice, PageHeader, PageLoader } from '@/components/ui';
import { useToast } from '@/context/ToastContext';
import { errorMessage } from '@/lib/api';

const schema = z.object({
  read: z.literal(true, {
    errorMap: () => ({ message: 'Confirm you have read the information.' }),
  }),
  study: z.literal(true, {
    errorMap: () => ({ message: 'You need to agree to take part to continue.' }),
  }),
  webcam: z.literal(true, {
    errorMap: () => ({
      message: 'The webcam is required in this study. If you prefer not to use it, you can keep using everyday practice instead.',
    }),
  }),
});
type Form = z.infer<typeof schema>;

function CameraCheck() {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<'idle' | 'on' | 'failed'>('idle');
  const stream = useRef<MediaStream | null>(null);
  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setState('idle');
  };
  useEffect(() => () => stream.current?.getTracks().forEach((t) => t.stop()), []);
  return (
    <div className="mt-3 rounded-md border border-rule bg-paper p-3">
      <div className="flex flex-wrap items-center gap-3">
        {state !== 'on' ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon={<Camera className="h-4 w-4" />}
            onClick={async () => {
              try {
                stream.current = await navigator.mediaDevices.getUserMedia({
                  video: true,
                  audio: false,
                });
                setState('on');
                requestAnimationFrame(() => {
                  if (video.current) {
                    video.current.srcObject = stream.current;
                    video.current.play().catch(() => undefined);
                  }
                });
              } catch {
                setState('failed');
              }
            }}
          >
            Check my camera
          </Button>
        ) : (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon={<VideoOff className="h-4 w-4" />}
            onClick={stop}
          >
            Turn off preview
          </Button>
        )}
        <span className="text-sm text-ink-muted">
          {state === 'failed'
            ? "Your browser didn't allow camera access. Allow the camera for this site in your browser settings; the study needs it."
            : 'Preview stays on this device. Nothing is sent.'}
        </span>
      </div>
      {state === 'on' && (
        <video
          ref={video}
          muted
          playsInline
          className="mt-3 aspect-video w-full max-w-xs -scale-x-100 rounded-md bg-ink object-cover"
        />
      )}
    </div>
  );
}

export default function ConsentPage() {
  const enrollment = useEnrollment();
  const protocol = useQuery({ queryKey: ['protocol'], queryFn: studyService.protocol });
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const { register, handleSubmit, formState } = useForm<Form>({
    resolver: zodResolver(schema),
    defaultValues: {},
  });
  const save = useMutation({
    mutationFn: (v: Form) =>
      studyService.consent({
        protocolVersion: protocol.data!.version,
        study: v.study,
        webcam: true,
        rawVideoRetention: false,
      }),
    onSuccess: (e) => {
      qc.setQueryData(enrollmentKey, e);
      toast('Consent saved.');
      nav('/learn');
    },
  });

  if (enrollment.isLoading || protocol.isLoading) return <PageLoader />;
  if (protocol.error)
    return <ErrorState message={errorMessage(protocol.error)} onRetry={() => protocol.refetch()} />;
  if (!enrollment.isLoading && (!enrollment.data || enrollment.data.stage !== 'consent'))
    return <Navigate to="/learn" replace />;
  const p = protocol.data!;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={p.title} description={`Protocol version ${p.version}`} />
      <article className="panel p-6 sm:p-8">
        <div className="space-y-6">
          {p.sections.map((s) => (
            <section key={s.heading}>
              <h2 className="text-lg font-bold">{s.heading}</h2>
              <p className="mt-1.5 max-w-[68ch] text-ink-soft">{s.body}</p>
            </section>
          ))}
          <p className="text-sm text-ink-muted">
            Questions about the study:{' '}
            <a className="font-bold text-pen hover:underline" href={`mailto:${p.contact}`}>
              {p.contact}
            </a>
          </p>
        </div>

        <form
          onSubmit={handleSubmit((v) => save.mutate(v))}
          className="mt-8 space-y-5 border-t border-rule pt-6"
          noValidate
        >
          <h2 className="text-lg font-bold">Your choices</h2>
          {save.error && <Notice tone="low">{errorMessage(save.error)}</Notice>}
          <div>
            <Checkbox
              label="I have read and understood the information above."
              {...register('read')}
            />
            {formState.errors.read && (
              <p className="ml-8 mt-1 text-sm text-low">{formState.errors.read.message}</p>
            )}
          </div>
          <div>
            <Checkbox
              label="I agree to take part in this study."
              description="Required. You can withdraw at any time without penalty."
              {...register('study')}
            />
            {formState.errors.study && (
              <p className="ml-8 mt-1 text-sm text-low">{formState.errors.study.message}</p>
            )}
          </div>
          <div>
            <Checkbox
              label="I agree to webcam engagement estimation during the study practice session."
              description="Required for this study. Still frames are analysed and discarded; only the estimate, confidence and a quality flag are stored. No video is recorded."
              {...register('webcam')}
            />
            {formState.errors.webcam && (
              <p className="ml-8 mt-1 text-sm text-low">{formState.errors.webcam.message}</p>
            )}
            <div className="ml-8">
              <CameraCheck />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Button type="submit" size="lg" loading={save.isPending}>
              Save and continue
            </Button>
            <span className="text-sm text-ink-muted">Not ready? You can come back later.</span>
          </div>
        </form>
      </article>
    </div>
  );
}
