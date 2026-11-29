import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { AuthLayout } from './AuthLayout';
import { Button, Field, Input, Notice } from '@/components/ui';
import { useAuth } from '@/context/AuthContext';
import { ApiError, errorMessage } from '@/lib/api';

const schema = z
  .object({
    name: z.string().trim().min(2, 'Enter your name.').max(80),
    email: z.string().trim().email('Enter a valid email address.'),
    password: z
      .string()
      .min(8, 'Use at least 8 characters.')
      .regex(/[A-Za-z]/, 'Include at least one letter.')
      .regex(/\d/, 'Include at least one number.'),
    confirm: z.string(),
    inviteCode: z.string().trim().optional(),
  })
  .refine((v) => v.password === v.confirm, {
    path: ['confirm'],
    message: 'Passwords do not match.',
  });
type Form = z.infer<typeof schema>;

export default function RegisterPage() {
  const { register: signup } = useAuth();
  const nav = useNavigate();
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, formState, setError } = useForm<Form>({
    resolver: zodResolver(schema),
  });

  const onSubmit = handleSubmit(async ({ confirm: _c, ...v }) => {
    void _c;
    setServerError(null);
    try {
      await signup(v);
      nav('/learn', { replace: true });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'EMAIL_TAKEN')
        setError('email', { message: e.message });
      else if (e instanceof ApiError && e.fields)
        Object.entries(e.fields).forEach(([k, m]) => setError(k as keyof Form, { message: m }));
      else setServerError(errorMessage(e));
    }
  });

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Create an account to start practising. Joining a study is optional."
      footer={
        <>
          Already registered?{' '}
          <Link to="/login" className="font-bold text-pen hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {serverError && <Notice tone="low">{serverError}</Notice>}
        <Field label="Full name" error={formState.errors.name?.message}>
          {(p) => <Input {...p} autoComplete="name" {...register('name')} />}
        </Field>
        <Field
          label="Email"
          error={formState.errors.email?.message}
          hint="Used only to sign in. Research records use a pseudonymous ID."
        >
          {(p) => <Input {...p} type="email" autoComplete="email" {...register('email')} />}
        </Field>
        <Field
          label="Password"
          error={formState.errors.password?.message}
          hint="At least 8 characters, with a letter and a number."
        >
          {(p) => (
            <Input {...p} type="password" autoComplete="new-password" {...register('password')} />
          )}
        </Field>
        <Field label="Confirm password" error={formState.errors.confirm?.message}>
          {(p) => (
            <Input {...p} type="password" autoComplete="new-password" {...register('confirm')} />
          )}
        </Field>
        <Field
          label="Study code"
          optional
          hint="Only if your teacher gave you one. You can also add it later."
          error={formState.errors.inviteCode?.message}
        >
          {(p) => <Input {...p} {...register('inviteCode')} />}
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={formState.isSubmitting}>
          Create account
        </Button>
      </form>
    </AuthLayout>
  );
}
