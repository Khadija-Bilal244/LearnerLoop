import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '@/components/layout/Logo';
import { DemoBanner } from '@/components/layout/DemoBanner';

export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="graph-paper flex min-h-screen flex-col">
      <DemoBanner />
      <div className="flex flex-1 flex-col items-center justify-center px-4 py-10">
        <Link to="/" className="mb-8" aria-label="LearnerLoop home">
          <Logo />
        </Link>
        <main className="panel w-full max-w-[420px] p-6 shadow-lift sm:p-8">
          <h1 className="text-2xl font-extrabold">{title}</h1>
          {subtitle && <p className="mt-1 text-ink-muted">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </main>
        {footer && <div className="mt-5 text-sm text-ink-muted">{footer}</div>}
      </div>
    </div>
  );
}
