import { useCallback, useEffect, useRef, useState } from 'react';
import { sessionService } from '@/services/session';
import type { EngagementPrediction } from '@/types';

export type CameraStatus =
  'off' | 'requesting' | 'active' | 'paused' | 'denied' | 'unavailable' | 'interrupted';

interface Options {
  sessionId: string | null;
  /** Participant consented to webcam analysis. */
  consented: boolean;
  intervalSec: number;
  framesPerWindow: number;
  frameGapMs?: number;
  /** Square input size expected by the engagement model. */
  inputSize?: number;
}

/**
 * Captures short windows of still frames in the browser and sends them for inference.
 * - Nothing is recorded or stored client-side; frames exist only in memory for one request.
 * - One window in flight at a time; windows are skipped while the tab is hidden.
 * - Camera loss is reported as an `interrupted` event, never as low engagement.
 */
export function useWebcamEngagement({
  sessionId,
  consented,
  intervalSec,
  framesPerWindow,
  frameGapMs = 250,
  inputSize = 224,
}: Options) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const inflight = useRef<AbortController | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [status, setStatus] = useState<CameraStatus>('off');
  const [last, setLast] = useState<EngagementPrediction | null>(null);
  const [recent, setRecent] = useState<EngagementPrediction[]>([]);
  const [error, setError] = useState<string | null>(null);
  const statusRef = useRef(status);
  statusRef.current = status;

  const report = useCallback(
    (type: Parameters<typeof sessionService.reportEngagementEvent>[1]) => {
      if (sessionId) sessionService.reportEngagementEvent(sessionId, type).catch(() => undefined);
    },
    [sessionId],
  );

  const releaseStream = useCallback(() => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
    inflight.current?.abort();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const grabFrame = useCallback((): Promise<Blob | null> => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return Promise.resolve(null);
    const canvas = (canvasRef.current ??= document.createElement('canvas'));
    canvas.width = inputSize;
    canvas.height = inputSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return Promise.resolve(null);
    // centre square crop
    const s = Math.min(video.videoWidth, video.videoHeight);
    const sx = (video.videoWidth - s) / 2;
    const sy = (video.videoHeight - s) / 2;
    ctx.drawImage(video, sx, sy, s, s, 0, 0, inputSize, inputSize);
    return new Promise((res) => canvas.toBlob((b) => res(b), 'image/jpeg', 0.8));
  }, [inputSize]);

  const captureWindow = useCallback(async () => {
    if (!sessionId || statusRef.current !== 'active' || inflight.current) return;
    if (document.visibilityState === 'hidden') return;
    const capturedAt = new Date().toISOString();
    const frames: Blob[] = [];
    for (let i = 0; i < framesPerWindow; i++) {
      const f = await grabFrame();
      if (f) frames.push(f);
      if (i < framesPerWindow - 1) await new Promise((r) => setTimeout(r, frameGapMs));
    }
    if (!frames.length || statusRef.current !== 'active') return;
    const ctrl = new AbortController();
    inflight.current = ctrl;
    try {
      const pred = await sessionService.sendEngagementWindow(
        sessionId,
        frames,
        capturedAt,
        ctrl.signal,
      );
      setLast(pred);
      setRecent((xs) => [...xs.slice(-29), pred]);
      setError(null);
    } catch {
      if (!ctrl.signal.aborted)
        setError('Engagement service unreachable. Learning continues normally.');
    } finally {
      inflight.current = null;
      frames.length = 0; // drop references so frames can be GC'd
    }
  }, [sessionId, framesPerWindow, frameGapMs, grabFrame]);

  const startLoop = useCallback(() => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = window.setInterval(captureWindow, intervalSec * 1000);
  }, [captureWindow, intervalSec]);

  const start = useCallback(async () => {
    if (!consented || !sessionId) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('unavailable');
      report('unavailable');
      return;
    }
    setStatus('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      streamRef.current = stream;
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        releaseStream();
        setStatus('interrupted');
        report('interrupted');
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setStatus('active');
      report('resumed');
    } catch (e) {
      const name = (e as DOMException)?.name;
      const denied = name === 'NotAllowedError' || name === 'SecurityError';
      setStatus(denied ? 'denied' : 'unavailable');
      report(denied ? 'declined' : 'unavailable');
    }
  }, [consented, sessionId, report, releaseStream]);

  const pause = useCallback(() => {
    releaseStream();
    setStatus('paused');
    report('paused');
  }, [releaseStream, report]);

  // (Re)start the capture loop whenever we become active.
  useEffect(() => {
    if (status === 'active') startLoop();
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, [status, startLoop]);

  // Reattach the stream if the <video> element remounts.
  useEffect(() => {
    if (
      status === 'active' &&
      videoRef.current &&
      streamRef.current &&
      !videoRef.current.srcObject
    ) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => undefined);
    }
  });

  // Consent withdrawn mid-session → stop immediately.
  useEffect(() => {
    if (!consented && streamRef.current) {
      releaseStream();
      setStatus('off');
    }
  }, [consented, releaseStream]);

  useEffect(() => releaseStream, [releaseStream]);

  const stop = useCallback(() => {
    releaseStream();
    setStatus('off');
  }, [releaseStream]);

  return { videoRef, status, last, recent, error, start, pause, stop };
}
