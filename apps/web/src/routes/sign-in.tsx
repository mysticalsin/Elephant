import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RequestOtpBody, VerifyPasscodeBody } from '@vision/core';
import { ArrowLeft, CircleAlert, Eye, EyeOff, MailCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Navigate, useSearchParams } from 'react-router';
import { SignInUnavailable } from '@/components/auth/SignInUnavailable';
import { Lockup } from '@/components/brand/Logo';
import { ThemeToggle } from '@/components/shell/ThemeToggle';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { DirectionalView, ErrorShakeField } from '@/components/ui/motion-primitives';
import { OtpInput } from '@/components/ui/otp-input';
import { api, ApiError } from '@/lib/api';
import { safeNext, sectionsOf, useMe, type StaffUser } from '@/lib/auth';
import { useCountdown } from '@/lib/countdown';
import type { TravelDirection } from '@/lib/motion';
import { ME_KEY } from '@/lib/query';
import { useAuthProvider } from '@/lib/viewer';

export const RESEND_AFTER_SECONDS = 30;
const PRIVACY_LINE = 'Your email address is only used to sign you in to Elephant.';

type EmailForm = z.input<typeof RequestOtpBody>;
type EmailValues = z.output<typeof RequestOtpBody>;
type PasscodeForm = z.input<typeof VerifyPasscodeBody>;
type PasscodeValues = z.output<typeof VerifyPasscodeBody>;

function requestErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'rate_limited')
      return 'Too many requests. Wait a few minutes, then try again.';
    if (err.code === 'network') return err.message;
  }
  return 'We could not send a code. Try again.';
}

function verifyErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'rate_limited')
      return 'Too many attempts. Wait a few minutes, then request a new code.';
    if (err.code === 'network') return err.message;
    if (err.status === 400)
      return 'That code is not valid or has expired. Check it, or request a new one.';
  }
  return 'We could not check that code. Try again.';
}

function passcodeErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'rate_limited')
      return 'Too many attempts. Wait a few minutes, then try again.';
    if (err.code === 'network') return err.message;
    if (err.status === 400)
      return 'That email or access code is not valid. Check both and try again.';
  }
  return 'We could not sign you in. Try again.';
}

function EmailStep({ onSent }: { onSent: (email: string) => void }) {
  const [shakeCount, setShakeCount] = useState(0);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<EmailForm, unknown, EmailValues>({
    resolver: zodResolver(RequestOtpBody),
    defaultValues: { email: '' },
  });
  const request = useMutation({
    mutationFn: (email: string) =>
      api<{ ok: true }>('/api/auth/otp/request', { method: 'POST', body: { email } }),
    onError: () => setShakeCount((n) => n + 1),
  });
  // isPending flips on the next render, so a second submit in this turn would send another code.
  const sending = useRef(false);
  const submit = handleSubmit(
    ({ email }) => {
      if (sending.current) return;
      sending.current = true;
      request.mutate(email, {
        onSuccess: () => onSent(email),
        onSettled: () => {
          sending.current = false;
        },
      });
    },
    () => setShakeCount((n) => n + 1),
  );
  const fieldError = errors.email ? 'Enter a valid work email address.' : null;

  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
      <div>
        <h1 className="text-[20px] font-semibold leading-tight tracking-[-0.02em] text-heading">
          Sign in to Elephant
        </h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
          Enter your work email and we will send you a code.
        </p>
      </div>

      <div>
        <Label htmlFor="email" className="mb-1.5 text-[12.5px] font-medium text-heading">
          Work email
        </Label>
        <ErrorShakeField shakeKey={shakeCount} invalid={Boolean(fieldError || request.isError)}>
          <Input
            id="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            placeholder="name@company.com"
            className="h-9 rounded-[6px] px-3 text-[13.5px]"
            aria-invalid={fieldError || request.isError ? true : undefined}
            aria-describedby={fieldError ? 'email-error' : undefined}
            {...register('email')}
          />
        </ErrorShakeField>
        {fieldError ? (
          <p
            id="email-error"
            role="alert"
            className="mt-1.5 flex items-center gap-1.5 text-[12px] text-danger"
          >
            <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
            {fieldError}
          </p>
        ) : null}
      </div>

      {request.isError ? (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-[6px] border border-danger/25 bg-danger-soft px-3 py-2 text-[12.5px] text-danger"
        >
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{requestErrorMessage(request.error)}</span>
        </p>
      ) : null}

      <Button type="submit" size="lg" className="w-full" loading={request.isPending}>
        {request.isPending ? 'Sending code' : 'Send code'}
      </Button>
    </form>
  );
}

function CodeStep({ email, onBack }: { email: string; onBack: () => void }) {
  const client = useQueryClient();
  const [code, setCode] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const { remaining, restart } = useCountdown(RESEND_AFTER_SECONDS);
  const otp = useRef<HTMLDivElement>(null);

  const verify = useMutation({
    mutationFn: (value: string) =>
      api<{ user: StaffUser }>('/api/auth/otp/verify', {
        method: 'POST',
        body: { email, code: value },
      }),
    // Setting the user is the sign-in: the route sees it and redirects to the destination.
    onSuccess: ({ user }) => client.setQueryData(ME_KEY, { ...user, sections: sectionsOf(user) }),
    onError: () => {
      setCode('');
      setShake((n) => n + 1);
      requestAnimationFrame(() => otp.current?.querySelector('input')?.focus());
    },
  });
  const resend = useMutation({
    mutationFn: () =>
      api<{ ok: true }>('/api/auth/otp/request', { method: 'POST', body: { email } }),
    onSuccess: () => {
      restart();
      setCode('');
      setNotice('We have sent a new code.');
      verify.reset();
    },
  });

  const complete = /^\d{6}$/.test(code);
  const submit = (value: string) => {
    if (!verify.isPending && /^\d{6}$/.test(value)) {
      setNotice(null);
      verify.mutate(value);
    }
  };

  useEffect(() => {
    if (resend.isError) setNotice(null);
  }, [resend.isError]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(code);
      }}
      noValidate
      className="grid grid-cols-1 gap-5"
    >
      <div>
        <h1 className="text-[20px] font-semibold leading-tight tracking-[-0.02em] text-heading">
          Check your email
        </h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
          If this address can use Elephant, we&apos;ve sent a code.
        </p>
        <p className="mt-2.5 inline-flex max-w-full items-center gap-1.5 rounded-[6px] border border-border bg-surface-subtle px-2.5 py-1 text-[12px] text-foreground">
          <MailCheck className="size-3.5 shrink-0 text-link" aria-hidden="true" />
          <span className="min-w-0 truncate">{email}</span>
        </p>
      </div>

      <div key={shake} ref={otp} className={shake > 0 ? 'vx-shake' : undefined}>
        <OtpInput
          value={code}
          onChange={setCode}
          onComplete={submit}
          disabled={verify.isPending}
          invalid={verify.isError}
          autoFocus
          label="Sign-in code"
          describedBy="code-status"
        />
      </div>

      <div id="code-status" className="min-h-5 text-[12.5px]" aria-live="polite">
        {verify.isPending ? <p className="text-muted-foreground">Checking your code</p> : null}
        {verify.isError ? (
          <p role="alert" className="flex items-start gap-1.5 text-danger">
            <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>{verifyErrorMessage(verify.error)}</span>
          </p>
        ) : null}
        {resend.isError ? (
          <p role="alert" className="flex items-start gap-1.5 text-danger">
            <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>{requestErrorMessage(resend.error)}</span>
          </p>
        ) : null}
        {notice && !verify.isError && !verify.isPending ? (
          <p className="text-success-text">{notice}</p>
        ) : null}
      </div>

      <Button type="submit" size="lg" className="w-full" loading={verify.isPending} disabled={!complete}>
        {verify.isPending ? 'Checking code' : 'Sign in'}
      </Button>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <Button type="button" variant="ghost" size="sm" onClick={onBack} className="-ml-2">
          <ArrowLeft aria-hidden="true" /> Use a different email
        </Button>
        {remaining > 0 ? (
          <span className="font-mono text-[11.5px] tabular-nums text-muted-foreground">
            Resend code in {remaining} s
          </span>
        ) : (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={resend.isPending}
            onClick={() => resend.mutate()}
          >
            Resend code
          </Button>
        )}
      </div>
    </form>
  );
}

/** Private-only passcode sign-in: invited email plus shared founder access code. */
function PasscodeStep() {
  const client = useQueryClient();
  const [showCode, setShowCode] = useState(false);
  const [shakeCount, setShakeCount] = useState(0);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<PasscodeForm, unknown, PasscodeValues>({
    resolver: zodResolver(VerifyPasscodeBody),
    defaultValues: { email: '', passcode: '' },
  });
  const verify = useMutation({
    mutationFn: (body: PasscodeValues) =>
      api<{ user: StaffUser }>('/api/auth/passcode/verify', {
        method: 'POST',
        body,
      }),
    // Setting the user is the sign-in: the route sees it and redirects to the destination.
    onSuccess: ({ user }) => client.setQueryData(ME_KEY, { ...user, sections: sectionsOf(user) }),
    onError: () => setShakeCount((n) => n + 1),
  });
  const submitting = useRef(false);
  const submit = handleSubmit(
    (values) => {
      if (submitting.current) return;
      submitting.current = true;
      verify.mutate(values, {
        onSettled: () => {
          submitting.current = false;
        },
      });
    },
    () => setShakeCount((n) => n + 1),
  );

  const emailError = errors.email ? 'Enter a valid email address.' : null;
  const passcodeError = errors.passcode ? 'Enter your access code.' : null;
  const hasAnyError = Boolean(emailError || passcodeError || verify.isError);

  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-4">
      <div className="mb-1">
        <h1 className="text-[20px] font-semibold leading-tight tracking-[-0.02em] text-heading">
          Sign in to Elephant
        </h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
          Enter your invited email and access code.
        </p>
      </div>

      <ErrorShakeField shakeKey={shakeCount} invalid={hasAnyError} className="grid gap-4 p-0.5">
        <div>
          <Label htmlFor="email" className="mb-1.5 text-[12.5px] font-medium text-heading">
            Email
          </Label>
          <Input
            id="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            placeholder="name@company.com"
            className="h-9 rounded-[6px] px-3 text-[13.5px]"
            aria-invalid={emailError || verify.isError ? true : undefined}
            aria-describedby={emailError ? 'email-error' : undefined}
            {...register('email')}
          />
          {emailError ? (
            <p
              id="email-error"
              role="alert"
              className="mt-1.5 flex items-center gap-1.5 text-[12px] text-danger"
            >
              <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
              {emailError}
            </p>
          ) : null}
        </div>

        <div>
          <Label htmlFor="passcode" className="mb-1.5 text-[12.5px] font-medium text-heading">
            Access code
          </Label>
          <div className="relative">
            <Input
              id="passcode"
              type={showCode ? 'text' : 'password'}
              autoComplete="current-password"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="Enter your access code"
              className="h-9 rounded-[6px] pl-3 pr-9 text-[13.5px]"
              aria-invalid={passcodeError || verify.isError ? true : undefined}
              aria-describedby={passcodeError ? 'passcode-error' : undefined}
              {...register('passcode')}
            />
            <button
              type="button"
              onClick={() => setShowCode((v) => !v)}
              aria-label={showCode ? 'Hide access code' : 'Show access code'}
              className="studio-press absolute inset-y-0 right-0 flex items-center px-2.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {showCode ? (
                <EyeOff className="size-3.5" aria-hidden="true" />
              ) : (
                <Eye className="size-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
          {passcodeError ? (
            <p
              id="passcode-error"
              role="alert"
              className="mt-1.5 flex items-center gap-1.5 text-[12px] text-danger"
            >
              <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
              {passcodeError}
            </p>
          ) : null}
        </div>
      </ErrorShakeField>

      {verify.isError ? (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-[6px] border border-danger/25 bg-danger-soft px-3 py-2 text-[12.5px] text-danger"
        >
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{passcodeErrorMessage(verify.error)}</span>
        </p>
      ) : null}

      <Button type="submit" size="lg" className="mt-1 w-full" loading={verify.isPending}>
        {verify.isPending ? 'Signing in' : 'Sign in'}
      </Button>
    </form>
  );
}

/** Access One-time PIN: Access emails and checks the code, then sends the browser back to /auth/staff. */
function AccessStep({ next, refused }: { next: string; refused: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-5">
      <div>
        <h1 className="text-[20px] font-semibold leading-tight tracking-[-0.02em] text-heading">
          Sign in to Elephant
        </h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
          We&apos;ll email you a 6-digit code to confirm it&apos;s you.
        </p>
      </div>

      {refused ? (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-[6px] border border-danger/25 bg-danger-soft px-3 py-2 text-[12.5px] text-danger"
        >
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            This email address cannot use Elephant. Use your work email, or ask an administrator for
            access.
          </span>
        </p>
      ) : null}

      <Button
        type="button"
        size="lg"
        className="w-full"
        onClick={() => window.location.assign(`/auth/staff?next=${encodeURIComponent(next)}`)}
      >
        Sign in with email code
      </Button>
    </div>
  );
}

export default function SignInPage() {
  const [params] = useSearchParams();
  const me = useMe();
  const [email, setEmail] = useState<string | null>(null);
  const [stepDirection, setStepDirection] = useState<TravelDirection>(1);
  const { provider, retry, retrying } = useAuthProvider();

  if (me.data) return <Navigate to={safeNext(params.get('next'))} replace />;

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border/70 px-6 py-3.5 sm:px-8">
        <Lockup tone="auto" />
        <ThemeToggle />
      </header>

      <main
        id="main"
        className="flex flex-1 flex-col items-center justify-center px-4 py-10 sm:px-6"
      >
        <div className="vx-rise w-full max-w-[400px]" style={{ animationDelay: '80ms' }}>
          {params.get('link') === 'expired' ? (
            <div
              role="alert"
              className="mb-3.5 flex items-start gap-2.5 rounded-[8px] border border-warning-text/30 bg-warning-soft px-3.5 py-2.5 text-[12.5px] leading-relaxed text-warning-text"
            >
              <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <p>
                {provider === 'passcode'
                  ? 'This sign-in link has expired or was already used. Sign in with your email and access code below.'
                  : 'This sign-in link has expired or was already used. Enter your email to get a code instead.'}
              </p>
            </div>
          ) : null}

          <div className="rounded-[10px] border border-border bg-card p-6 shadow-card">
            {provider === undefined ? (
              <p role="status" className="text-[13px] text-muted-foreground">
                Loading
              </p>
            ) : provider === 'unavailable' ? (
              <SignInUnavailable onRetry={retry} retrying={retrying} />
            ) : provider === 'cloudflare-access' ? (
              <AccessStep
                next={safeNext(params.get('next'))}
                refused={params.get('error') === 'not_allowed'}
              />
            ) : provider === 'passcode' ? (
              <PasscodeStep />
            ) : (
              <DirectionalView
                viewKey={email === null ? 'email' : 'code'}
                direction={stepDirection}
              >
                {email === null ? (
                  <EmailStep
                    onSent={(nextEmail) => {
                      setStepDirection(1);
                      setEmail(nextEmail);
                    }}
                  />
                ) : (
                  <CodeStep
                    email={email}
                    onBack={() => {
                      setStepDirection(-1);
                      setEmail(null);
                    }}
                  />
                )}
              </DirectionalView>
            )}

            <p className="mt-6 border-t border-divider pt-4 text-[11.5px] leading-relaxed text-muted-foreground">
              {PRIVACY_LINE}
            </p>
          </div>

          <p className="mt-5 text-center font-mono text-[11px] text-muted-foreground">
            Elephant · Private Reservoir &amp; Governed GTM
          </p>
        </div>
      </main>
    </div>
  );
}
