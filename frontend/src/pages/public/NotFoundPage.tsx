import { Link } from 'react-router-dom';
import { Logo } from '@/components/layout/Logo';

export default function NotFoundPage() {
  return (
    <div className="graph-paper flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
      <Logo />
      <h1 className="mt-6 text-3xl font-extrabold">This page doesn't exist</h1>
      <p className="text-ink-muted">The link may be out of date.</p>
      <Link to="/" className="rounded-md bg-pen px-5 py-2.5 font-bold text-white hover:bg-pen-dark">
        Go to the start page
      </Link>
    </div>
  );
}
