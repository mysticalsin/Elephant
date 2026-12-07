import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Download, Lock, Mail, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { api } from '@/lib/api';

interface PublicLeadMagnet {
  id: string;
  slug: string;
  title: string;
  headline: string;
  description: string;
  requireCorporateEmail: boolean;
  hasDocumentPack: boolean;
  hasVideo: boolean;
}

/** Public OTP-gated Proof Lead Magnet page (/m/:slug) (#4). */
export default function LeadMagnetPublicPage() {
  const { slug = '' } = useParams();
  const [search] = useSearchParams();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'otp' | 'unlocked'>('email');
  const [unlocked, setUnlocked] = useState<{
    company: string;
    documentShareUrl: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['public-gtm', 'lead-magnet', slug],
    queryFn: () =>
      api<{ leadMagnet: PublicLeadMagnet }>(`/api/public/gtm/lead-magnets/${slug}`),
  });

  const requestOtp = useMutation({
    mutationFn: () =>
      api(`/api/public/gtm/lead-magnets/${slug}/request-otp`, {
        method: 'POST',
        body: {
          email,
          utmSource: search.get('utm_source') ?? undefined,
          utmCampaign: search.get('utm_campaign') ?? undefined,
        },
      }),
    onSuccess: () => {
      setError(null);
      setStep('otp');
    },
    onError: (err: Error) => setError(err.message),
  });

  const verifyOtp = useMutation({
    mutationFn: () =>
      api<{ unlocked: boolean; company: string; documentShareUrl: string | null }>(
        `/api/public/gtm/lead-magnets/${slug}/verify`,
        { method: 'POST', body: { email, code } },
      ),
    onSuccess: (res) => {
      setError(null);
      setUnlocked({ company: res.company, documentShareUrl: res.documentShareUrl });
      setStep('unlocked');
    },
    onError: (err: Error) => setError(err.message),
  });

  const magnet = query.data?.leadMagnet;

  return (
    <div className="min-h-dvh bg-background text-foreground flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-xl rounded-3xl border border-border bg-card p-8 shadow-lg space-y-6">
        {query.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading toolkit…</p>
        ) : !magnet ? (
          <div className="space-y-2 text-center">
            <h1 className="text-xl font-semibold">Toolkit not found</h1>
            <p className="text-sm text-muted-foreground">This lead magnet is unavailable.</p>
          </div>
        ) : (
          <>
            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                <ShieldCheck className="h-3.5 w-3.5" />
                Verified Proof Toolkit
              </div>
              <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                {magnet.headline}
              </h1>
              {magnet.description && (
                <p className="text-sm text-muted-foreground">{magnet.description}</p>
              )}
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
              >
                {error}
              </div>
            )}

            {step === 'email' && (
              <form
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  requestOtp.mutate();
                }}
              >
                <div className="space-y-1.5">
                  <Label htmlFor="lead-email">
                    {magnet.requireCorporateEmail ? 'Work email address' : 'Email address'}
                  </Label>
                  <Input
                    id="lead-email"
                    type="email"
                    required
                    placeholder="alex@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <Button type="submit" className="w-full" disabled={requestOtp.isPending}>
                  <Mail className="h-4 w-4" />
                  {requestOtp.isPending ? 'Sending code…' : `Unlock ${magnet.title}`}
                </Button>
                <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5" />
                  6-digit email verification — no spam, instant access.
                </p>
              </form>
            )}

            {step === 'otp' && (
              <form
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  verifyOtp.mutate();
                }}
              >
                <p className="text-sm text-muted-foreground">
                  We emailed a 6-digit code to <strong>{email}</strong>.
                </p>
                <div className="space-y-1.5">
                  <Label htmlFor="lead-code">6-digit verification code</Label>
                  <Input
                    id="lead-code"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    placeholder="123456"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  />
                </div>
                <Button type="submit" className="w-full" disabled={verifyOtp.isPending}>
                  {verifyOtp.isPending ? 'Verifying…' : 'Verify & Unlock'}
                </Button>
              </form>
            )}

            {step === 'unlocked' && unlocked && (
              <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-6 space-y-4">
                <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-medium">
                  <CheckCircle2 className="h-5 w-5" />
                  Toolkit unlocked{unlocked.company ? ` for ${unlocked.company}` : ''}!
                </div>
                {unlocked.documentShareUrl ? (
                  <Link
                    to={unlocked.documentShareUrl}
                    className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90"
                  >
                    <Download className="h-4 w-4" />
                    Open & Download Toolkit Files
                  </Link>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Your corporate email is verified. Explore our{' '}
                    <Link to="/solutions" className="text-primary underline">
                      Verified Proof Hub
                    </Link>
                    .
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
