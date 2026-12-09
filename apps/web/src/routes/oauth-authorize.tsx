import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Briefcase,
  CheckCircle2,
  CircleAlert,
  Eye,
  EyeOff,
  Film,
  Link2,
  MailCheck,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Lockup } from '@/components/brand/Logo';
import { ThemeToggle } from '@/components/shell/ThemeToggle';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { ErrorShakeField } from '@/components/ui/motion-primitives';
import { api, ApiError } from '@/lib/api';
import { sectionsOf, useMe, type StaffUser } from '@/lib/auth';
import { initialsOf } from '@/lib/format';
import { ME_KEY } from '@/lib/query';

interface OAuthApproveBody {
  client_id: string;
  redirect_uri: string;
  state?: string;
  code_challenge: string;
  code_challenge_method: string;
  scope?: string;
  resource?: string;
}

interface OAuthApproveResponse {
  redirectUrl: string;
}

const REQUESTED_PERMISSIONS = [
  {
    icon: Briefcase,
    title: 'Manage Deals, Contacts, Tasks, Events, Docs & Messages',
    detail:
      'Read and update your Elephant CRM pipeline, activities, events, documents, and workspace records.',
  },
  {
    icon: Film,
    title: 'Generate & export videos directly into Elephant Storage',
    detail:
      'Build storyboards, store rendered HD videos and posters in Elephant Videos, and prepare tracked screenings.',
  },
  {
    icon: MailCheck,
    title: 'Draft outreach for founder approval',
    detail:
      'Prepare buyer emails and follow-ups inside Elephant governed queues without sending automatically.',
  },
] as const;

function parseSafeRedirectUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') return parsed;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function friendlyClientLabel(clientId: string, redirectHost: string | null): string {
  const haystack = `${clientId} ${redirectHost ?? ''}`.toLowerCase();
  if (haystack.includes('claude') || haystack.includes('anthropic')) {
    return 'Claude (Anthropic)';
  }
  if (redirectHost === 'localhost' || redirectHost === '127.0.0.1') {
    return 'Claude Code / Local MCP Client';
  }
  return clientId || 'External MCP Client';
}

function passcodeErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'rate_limited') {
      return 'Too many attempts. Wait a few minutes, then try again.';
    }
    if (err.code === 'network') return err.message;
    if (err.status === 400 || err.status === 401) {
      return 'That email or access code is not valid. Check both and try again.';
    }
    return err.message;
  }
  return 'We could not sign you in. Try again.';
}

function approveErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    return err.message;
  }
  return 'Could not complete OAuth authorization. Try again.';
}

function InlinePasscodeSignIn() {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [passcode, setPasscode] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [shakeCount, setShakeCount] = useState(0);

  const verify = useMutation({
    mutationFn: (body: { email: string; passcode: string }) =>
      api<{ user: StaffUser }>('/api/auth/passcode/verify', {
        method: 'POST',
        body,
      }),
    onSuccess: ({ user }) => {
      queryClient.setQueryData(ME_KEY, { ...user, sections: sectionsOf(user) });
      void queryClient.invalidateQueries({ queryKey: ME_KEY });
    },
    onError: () => setShakeCount((n) => n + 1),
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedEmail = email.trim();
    const trimmedCode = passcode.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setValidationError('Enter a valid Elephant work email address.');
      setShakeCount((n) => n + 1);
      return;
    }
    if (!trimmedCode) {
      setValidationError('Enter your Elephant access code.');
      setShakeCount((n) => n + 1);
      return;
    }
    setValidationError(null);
    verify.mutate({ email: trimmedEmail, passcode: trimmedCode });
  };

  const hasError = Boolean(validationError || verify.isError);

  return (
    <form onSubmit={handleSubmit} noValidate className="grid grid-cols-1 gap-4">
      <div>
        <div className="mb-2.5 inline-flex items-center gap-1.5 rounded-[5px] border border-border bg-surface-subtle px-2 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
          <ShieldCheck className="size-3.5 text-primary" aria-hidden="true" />
          <span>OAuth 2.1 + PKCE</span>
        </div>
        <h1 className="text-[20px] font-semibold leading-tight tracking-[-0.02em] text-heading">
          Sign in to connect Claude
        </h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
          Sign in with your Elephant email and access code to review and approve this connection.
        </p>
      </div>

      <ErrorShakeField shakeKey={shakeCount} invalid={hasError} className="grid gap-4 p-0.5">
        <div>
          <Label htmlFor="oauth-email" className="mb-1.5 text-[12.5px] font-medium text-heading">
            Email
          </Label>
          <Input
            id="oauth-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={hasError ? true : undefined}
            placeholder="founder@company.com"
            className="h-9 rounded-[6px] px-3 text-[13.5px]"
          />
        </div>

        <div>
          <Label htmlFor="oauth-passcode" className="mb-1.5 text-[12.5px] font-medium text-heading">
            Access code
          </Label>
          <div className="relative">
            <Input
              id="oauth-passcode"
              type={showCode ? 'text' : 'password'}
              autoComplete="current-password"
              autoCapitalize="none"
              spellCheck={false}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              aria-invalid={hasError ? true : undefined}
              placeholder="Enter your access code"
              className="h-9 rounded-[6px] pl-3 pr-9 text-[13.5px]"
            />
            <button
              type="button"
              onClick={() => setShowCode((prev) => !prev)}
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
        </div>
      </ErrorShakeField>

      {validationError ? (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-[6px] border border-danger/25 bg-danger-soft px-3 py-2 text-[12.5px] text-danger"
        >
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{validationError}</span>
        </p>
      ) : null}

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
        {verify.isPending ? 'Signing in' : 'Sign in & continue'}
      </Button>
    </form>
  );
}

export default function OAuthAuthorizePage() {
  const [params] = useSearchParams();
  const me = useMe();

  const clientId = params.get('client_id')?.trim() ?? '';
  const redirectUri = params.get('redirect_uri')?.trim() ?? '';
  const state = params.get('state')?.trim() ?? '';
  const codeChallenge = params.get('code_challenge')?.trim() ?? '';
  const codeChallengeMethod = params.get('code_challenge_method')?.trim() || 'S256';
  const scope = params.get('scope')?.trim() ?? '';
  const resource = params.get('resource')?.trim() ?? '';

  const parsedRedirect = redirectUri ? parseSafeRedirectUrl(redirectUri) : null;
  const missingRequiredParams = !clientId || !parsedRedirect || !codeChallenge;
  const clientLabel = friendlyClientLabel(clientId, parsedRedirect?.hostname ?? null);
  const scopeTokens = scope
    ? scope
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  useEffect(() => {
    document.title = 'Connect Claude · Elephant';
  }, []);

  const approve = useMutation({
    mutationFn: () => {
      const body: OAuthApproveBody = {
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: codeChallenge,
        code_challenge_method: codeChallengeMethod,
        ...(state ? { state } : {}),
        ...(scope ? { scope } : {}),
        ...(resource ? { resource } : {}),
      };
      return api<OAuthApproveResponse>('/api/v2/gtm/claude/oauth/approve', {
        method: 'POST',
        body,
      });
    },
    onSuccess: (res) => {
      if (res.redirectUrl) {
        window.location.assign(res.redirectUrl);
      }
    },
  });

  const handleCancel = () => {
    if (!parsedRedirect) return;
    const cancelUrl = new URL(parsedRedirect.toString());
    cancelUrl.searchParams.set('error', 'access_denied');
    cancelUrl.searchParams.set('error_description', 'The user declined the authorization request.');
    if (state) {
      cancelUrl.searchParams.set('state', state);
    }
    window.location.assign(cancelUrl.toString());
  };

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
        <div className="vx-rise w-full max-w-[440px]" style={{ animationDelay: '80ms' }}>
          <div className="rounded-[10px] border border-border bg-card p-6 shadow-card">
            {missingRequiredParams ? (
              <div className="grid gap-4">
                <div className="flex items-center gap-2 text-danger">
                  <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
                  <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-heading">
                    Invalid OAuth authorization request
                  </h1>
                </div>
                <p className="text-[13px] leading-relaxed text-muted-foreground">
                  This connection request is missing required OAuth 2.1 PKCE parameters
                  (<code className="text-[12px]">client_id</code>, valid{' '}
                  <code className="text-[12px]">redirect_uri</code>, or{' '}
                  <code className="text-[12px]">code_challenge</code>). Start the connection again
                  from Claude Settings -&gt; Connectors.
                </p>
                <div className="pt-1">
                  <Button asChild variant="secondary" size="lg" className="w-full">
                    <Link to="/claude?tab=connect">Open Claude Studio setup</Link>
                  </Button>
                </div>
              </div>
            ) : me.isPending ? (
              <div role="status" className="grid gap-2 py-6 text-center">
                <p className="text-[13.5px] font-medium text-heading">Checking Elephant session</p>
                <p className="text-[12.5px] text-muted-foreground">
                  Verifying your workspace identity before showing connection permissions.
                </p>
              </div>
            ) : !me.data ? (
              <InlinePasscodeSignIn />
            ) : (
              <div className="grid gap-5">
                <div>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <span className="studio-pill">
                      <span
                        className="studio-pill-dot"
                        style={{ backgroundColor: 'var(--studio-green)' }}
                      />
                      OAuth 2.1 + PKCE
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                      <Link2 className="size-3" aria-hidden="true" />
                      {parsedRedirect.hostname}
                    </span>
                  </div>
                  <h1 className="text-[20px] font-semibold leading-tight tracking-[-0.02em] text-heading">
                    Connect Claude to Elephant
                  </h1>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
                    <strong className="font-medium text-heading">{clientLabel}</strong> wants to
                    connect to your Elephant workspace via Remote MCP.
                  </p>
                </div>

                {/* Signed-in founder identity badge */}
                <div className="flex items-center gap-3 rounded-[8px] border border-border bg-surface-subtle px-3.5 py-2.5">
                  <span
                    aria-hidden="true"
                    className="inline-flex size-8 shrink-0 items-center justify-center rounded-[6px] bg-primary font-mono text-[12px] font-semibold text-primary-foreground"
                  >
                    {initialsOf(me.data.name, me.data.email)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-heading">
                      {me.data.name || me.data.email}
                    </p>
                    <p className="truncate font-mono text-[11.5px] text-muted-foreground">
                      {me.data.email}
                    </p>
                  </div>
                  <span className="studio-pill capitalize">{me.data.role}</span>
                </div>

                {/* Requested permissions */}
                <div className="rounded-[8px] border border-border bg-background/60">
                  <div className="border-b border-divider px-3.5 py-2">
                    <p className="font-mono text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                      Requested permissions
                    </p>
                  </div>
                  <ul className="divide-y divide-divider">
                    {REQUESTED_PERMISSIONS.map((perm) => {
                      const Icon = perm.icon;
                      return (
                        <li key={perm.title} className="flex items-start gap-2.5 px-3.5 py-3">
                          <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-[5px] border border-border bg-card text-primary">
                            <Icon className="size-3.5" aria-hidden="true" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-[12.5px] font-medium leading-snug text-heading">
                              {perm.title}
                            </p>
                            <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">
                              {perm.detail}
                            </p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {scopeTokens.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-divider px-3.5 py-2">
                      <span className="font-mono text-[10.5px] text-muted-foreground">Scopes:</span>
                      {scopeTokens.map((token) => (
                        <span key={token} className="studio-kbd">
                          {token}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>

                {approve.isError ? (
                  <p
                    role="alert"
                    className="flex items-start gap-2 rounded-[6px] border border-danger/25 bg-danger-soft px-3 py-2 text-[12.5px] text-danger"
                  >
                    <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    <span>{approveErrorMessage(approve.error)}</span>
                  </p>
                ) : null}

                <div className="grid gap-2 pt-0.5">
                  <Button
                    type="button"
                    size="lg"
                    className="w-full"
                    loading={approve.isPending}
                    onClick={() => approve.mutate()}
                  >
                    {!approve.isPending ? (
                      <CheckCircle2 className="size-4" aria-hidden="true" />
                    ) : null}
                    {approve.isPending ? 'Approving connection' : 'Approve & Connect Claude'}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    className="w-full"
                    disabled={approve.isPending}
                    onClick={handleCancel}
                  >
                    Cancel
                  </Button>
                </div>

                <p className="border-t border-divider pt-3.5 text-[11.5px] leading-relaxed text-muted-foreground">
                  Redirecting to{' '}
                  <code className="break-all text-[11px] text-foreground">
                    {parsedRedirect.origin}
                    {parsedRedirect.pathname}
                  </code>
                  . You can revoke Claude sessions at any time from Claude Studio.
                </p>
              </div>
            )}
          </div>

          <p className="mt-5 text-center font-mono text-[11px] text-muted-foreground">
            Elephant · Private Reservoir &amp; Governed GTM
          </p>
        </div>
      </main>
    </div>
  );
}
