'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  LoginSchema,
  SignupSchema,
  type LoginInput,
  type SignupInput,
} from '@repo/shared';
import { ApiClientError, api } from '@/lib/api';
import { EyeIcon, EyeOffIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';

export interface AuthFormProps {
  mode: 'login' | 'signup';
}

type FieldErrors = Partial<Record<'email' | 'password', string>>;

/** Reusable Sign in / Create an account form backed by @repo/shared schemas. */
export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const isLogin = mode === 'login';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldErrors({});
    setFormError(null);

    const schema = isLogin ? LoginSchema : SignupSchema;
    const parsed = schema.safeParse({ email, password });

    if (!parsed.success) {
      const nextErrors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if ((key === 'email' || key === 'password') && !nextErrors[key]) {
          nextErrors[key] = issue.message;
        }
      }
      setFieldErrors(nextErrors);
      return;
    }

    setSubmitting(true);
    try {
      if (isLogin) {
        await api.auth.login(parsed.data as LoginInput);
      } else {
        await api.auth.signup(parsed.data as SignupInput);
      }
      router.push('/');
      router.refresh();
    } catch (error) {
      if (error instanceof ApiClientError) {
        setFormError(error.message);
      } else {
        setFormError('Unable to reach the server. Make sure the API is running.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">
          {isLogin ? 'Sign in' : 'Create an account'}
        </h2>
        <p className="mt-1.5 text-sm text-slate-500">
          {isLogin
            ? 'Welcome back!'
            : 'Start chatting with your private documents.'}
        </p>

        <form onSubmit={handleSubmit} noValidate className="mt-7 space-y-5">
          <Input
            id={`${mode}-email`}
            name="email"
            type="email"
            label="Email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={fieldErrors.email}
            required
          />

          <div>
            <Input
              id={`${mode}-password`}
              name="password"
              type={showPassword ? 'text' : 'password'}
              label="Password"
              autoComplete={isLogin ? 'current-password' : 'new-password'}
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={fieldErrors.password}
              required
              rightAdornment={
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="rounded p-1 text-slate-400 transition hover:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5046E5]"
                >
                  {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              }
            />

            {isLogin ? (
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => setForgotOpen(true)}
                  className="text-xs font-medium text-[#5046E5] transition hover:text-[#4338CA]"
                >
                  Forgot password?
                </button>
              </div>
            ) : (
              <p className="mt-2 text-xs text-slate-500">
                Use 8–128 characters.
              </p>
            )}
          </div>

          {formError && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
            >
              {formError}
            </div>
          )}

          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            className="w-full"
          >
            {isLogin ? 'Sign in' : 'Create an account'}
          </Button>
        </form>

        <div className="my-6 flex items-center gap-3">
          <div className="h-px flex-1 bg-slate-200" />
          <span className="text-xs text-slate-400">or</span>
          <div className="h-px flex-1 bg-slate-200" />
        </div>

        <Link
          href={isLogin ? '/signup' : '/login'}
          className="inline-flex h-11 w-full items-center justify-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-900 shadow-xs transition hover:bg-slate-50"
        >
          {isLogin ? 'Create an account' : 'Sign in'}
        </Link>
      </div>

      <Modal
        open={forgotOpen}
        title="Password reset"
        onClose={() => setForgotOpen(false)}
      >
        <p className="text-sm leading-6 text-slate-600">
          Self-service email password resets are disabled in V1 so no external
          mail SaaS sees account metadata. Create a new account or contact your
          workspace administrator to rotate credentials.
        </p>
        <div className="mt-5 flex justify-end">
          <Button variant="primary" size="sm" onClick={() => setForgotOpen(false)}>
            Got it
          </Button>
        </div>
      </Modal>
    </>
  );
}
