import { useEffect, useState } from 'react';

/** Seconds remaining until `startedAt + limitSec`. Updates every second. */
export function useCountdown(startedAt: string | undefined, limitSec: number | undefined) {
  const calc = () =>
    startedAt && limitSec
      ? Math.max(0, limitSec - (Date.now() - new Date(startedAt).getTime()) / 1000)
      : null;
  const [left, setLeft] = useState<number | null>(calc);
  useEffect(() => {
    setLeft(calc());
    if (!startedAt || !limitSec) return;
    const t = window.setInterval(() => setLeft(calc()), 1000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startedAt, limitSec]);
  return left;
}
