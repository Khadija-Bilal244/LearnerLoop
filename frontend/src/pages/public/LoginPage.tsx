import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { AuthLayout } from './AuthLayout';
import { Button, Field, Input, Notice } from '@/components/ui';
import { homeFor, useAuth } from '@/context/AuthContext';
import { env, errorMessage } from '@/lib/api';

const schema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(1, 'Enter your password.'),
});
type Form = z.infer<typeof schema>;

const DEMO = [
  ['Learner', 'student@demo.test'],
  ['Study participant', 'study@demo.test'],
  ['Teacher', 'teacher@demo.test'],
  ['Researcher', 'researcher@demo.test'],
  ['Administrator', 'admin@demo.test'],
] as const;

export default function LoginPage() {
  const { login } = useAuth();
  const nav = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, setValue, formState } = useForm<Form>({
    resolver: zodResolver(schema),
  });

  const onSubmit = handleSubmit(async (v) => {
    setServerError(null);
    try {
      const u = await login(v);
      nav(from && from !== '/login' ? from : homeFor(u.role), { replace: true });
    } catch (e) {
      setServerError(errorMessage(e));
    }
  });

  return (
    <AuthLayout
      title="Sign in"
      subtitle="Welcome back to LearnerLoop."
      footer={
        <>
          New participant?{' '}
          <Link to="/register" className="font-bold text-pen hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {serverError && <Notice tone="low">{serverError}</Notice>}
        <Field label="Email" error={formState.errors.email?.message}>
          {(p) => <Input {...p} type="email" autoComplete="email" {...register('email')} />}
        </Field>
        <Field label="Password" error={formState.errors.password?.message}>
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="current-password"
              {...register('password')}
            />
          )}
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={formState.isSubmitting}>
          Sign in
        </Button>
      </form>
      {env.useMock && (
        <div className="mt-6 border-t border-rule pt-4">
          <p className="mb-2 text-sm text-ink-muted">Demo accounts (password demo1234)</p>
          <div className="flex flex-wrap gap-2">
            {DEMO.map(([label, email]) => (
              <Button
                key={email}
                variant="secondary"
                size="sm"
                type="button"
                onClick={() => {
                  setValue('email', email);
                  setValue('password', 'demo1234');
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>
      )}
    </AuthLayout>
  );
}
