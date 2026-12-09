import {
  AlertCircle,
  ArrowDown,
  Award,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileSignature,
  Loader2,
  Lock,
  PenTool,
  Printer,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { Lockup } from '@/components/brand/Logo';
import { DocumentPaper } from '@/components/sign/DocumentPaper';
import { SignaturePad, type SignatureAdoptResult } from '@/components/sign/SignaturePad';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import {
  downloadCertificateHtml,
  downloadCertificateJson,
  formatSignTimestamp,
  useCompletePublicSignEnvelope,
  usePublicSignEnvelope,
  type CompletePublicSignatureResult,
  type SignCertificateOfCompletion,
  type SignFieldPlacement,
  type SignSignatureType,
} from '@/lib/docusign';

function isFieldFilled(
  field: SignFieldPlacement,
  value: string | boolean | undefined,
): boolean {
  if (field.kind === 'checkbox') return value === true;
  return typeof value === 'string' && value.trim().length > 0;
}

export function PublicSignPage() {
  const { token = '' } = useParams();
  const envelopeQuery = usePublicSignEnvelope(token);
  const completeMutation = useCompletePublicSignEnvelope(token);

  const payload = envelopeQuery.data ?? null;
  const [activePage, setActivePage] = useState(1);
  const [fieldValues, setFieldValues] = useState<Record<string, string | boolean>>({});
  const [adoptedSignature, setAdoptedSignature] = useState<{
    dataUrl: string;
    type: SignSignatureType;
    typedName: string | null;
  } | null>(null);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [padModalField, setPadModalField] = useState<SignFieldPlacement | null>(null);
  const [highlightedFieldId, setHighlightedFieldId] = useState<string | null>(null);
  const [completionResult, setCompletionResult] =
    useState<CompletePublicSignatureResult | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const fieldRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const consentSectionRef = useRef<HTMLElement | null>(null);
  const initializedTokenRef = useRef<string>('');

  // Initialize field values once payload arrives
  useEffect(() => {
    if (!payload) return;
    const key = `${token}:${payload.envelope_id}:${payload.signer.status}`;
    if (initializedTokenRef.current === key) return;
    initializedTokenRef.current = key;

    const todayIso = new Date().toISOString().slice(0, 10);
    const initial: Record<string, string | boolean> = {};
    for (const field of payload.fields_for_signer) {
      if (field.value !== null && field.value !== undefined) {
        initial[field.id] = field.value;
      } else if (field.kind === 'date') {
        initial[field.id] = todayIso;
      } else if (field.kind === 'checkbox') {
        initial[field.id] = false;
      } else {
        initial[field.id] = '';
      }
    }
    setFieldValues(initial);
    if (payload.signer.signature_data_url && payload.signer.signature_type) {
      setAdoptedSignature({
        dataUrl: payload.signer.signature_data_url,
        type: payload.signer.signature_type,
        typedName: payload.signer.typed_name,
      });
    }
    if (payload.signer.consent_accepted) {
      setConsentAccepted(true);
    }
    document.title = `${payload.title} | Elephant Sign · Rain`;
  }, [payload, token]);

  const requiredFields = useMemo(
    () => (payload?.fields_for_signer ?? []).filter((f) => f.required),
    [payload],
  );

  const completedRequiredCount = useMemo(
    () => requiredFields.filter((f) => isFieldFilled(f, fieldValues[f.id])).length,
    [requiredFields, fieldValues],
  );

  const nextIncompleteField = useMemo(
    () => requiredFields.find((f) => !isFieldFilled(f, fieldValues[f.id])) ?? null,
    [requiredFields, fieldValues],
  );

  const allRequiredDone =
    requiredFields.length === 0 || completedRequiredCount === requiredFields.length;

  const hasCapturedSignature = Boolean(adoptedSignature?.dataUrl);
  const canSubmit = allRequiredDone && hasCapturedSignature && consentAccepted;

  const isAlreadySigned =
    Boolean(completionResult) ||
    payload?.signer.status === 'signed' ||
    payload?.status === 'signed';

  const activeCertificate: SignCertificateOfCompletion | null =
    completionResult?.certificate ?? payload?.certificate ?? null;

  const copyToClipboard = (value: string, label: string) => {
    void navigator.clipboard.writeText(value).then(
      () => toast.success({ title: `${label} copied` }),
      () => toast.error({ title: `Could not copy ${label}` }),
    );
  };

  const handleAdoptFromPad = (result: SignatureAdoptResult) => {
    if (!padModalField) return;
    const targetField = padModalField;
    setFieldValues((prev) => {
      const next = { ...prev, [targetField.id]: result.dataUrl };
      // If user signed a primary Signature field, also store it as their primary adopted signature
      if (targetField.kind === 'signature') {
        for (const f of payload?.fields_for_signer ?? []) {
          if (f.kind === 'signature' && !prev[f.id]) {
            next[f.id] = result.dataUrl;
          }
        }
      }
      return next;
    });
    if (targetField.kind === 'signature' || !adoptedSignature) {
      setAdoptedSignature(result);
    }
    setPadModalField(null);
    setSubmitError(null);
    toast.success({
      title: targetField.kind === 'initials' ? 'Initials stamped' : 'Signature stamped on document',
    });
  };

  const handleJumpToNext = () => {
    if (nextIncompleteField) {
      if (nextIncompleteField.page !== activePage) {
        setActivePage(nextIncompleteField.page);
      }
      setHighlightedFieldId(nextIncompleteField.id);
      window.setTimeout(() => {
        const el = fieldRefs.current[nextIncompleteField.id];
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
      if (nextIncompleteField.kind === 'signature' || nextIncompleteField.kind === 'initials') {
        setPadModalField(nextIncompleteField);
      }
      return;
    }

    if (!hasCapturedSignature) {
      const firstSig = (payload?.fields_for_signer ?? []).find((f) => f.kind === 'signature');
      if (firstSig) {
        setPadModalField(firstSig);
        return;
      }
    }

    consentSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleCompleteAndSign = async () => {
    setSubmitError(null);
    if (!payload) return;

    if (!hasCapturedSignature || !adoptedSignature) {
      const firstSig = payload.fields_for_signer.find((f) => f.kind === 'signature');
      if (firstSig) {
        setPadModalField(firstSig);
      } else {
        setSubmitError('Please adopt your signature before completing.');
      }
      return;
    }

    if (nextIncompleteField) {
      setSubmitError(`Please complete required field "${nextIncompleteField.label}".`);
      handleJumpToNext();
      return;
    }

    if (!consentAccepted) {
      setSubmitError('Please check the binding electronic signature consent box below.');
      consentSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    try {
      const res = await completeMutation.mutateAsync({
        consent_accepted: true,
        signature_data_url: adoptedSignature.dataUrl,
        signature_type: adoptedSignature.type,
        typed_name: adoptedSignature.typedName ?? payload.signer.name,
        field_values: fieldValues,
      });
      setCompletionResult(res);
      toast.success({
        title: 'Agreement signed & sealed',
        description: 'Cryptographic SHA-256 certificate generated.',
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not submit your signature.';
      setSubmitError(msg);
      toast.error({ title: 'Signature submission failed', description: msg });
    }
  };

  // Loading State
  if (envelopeQuery.isPending) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-[#E9EEEA] p-6 text-[#16232A]">
        <Lockup />
        <div className="flex items-center gap-2.5 rounded-full border border-[#CCD5D0] bg-white px-5 py-2.5 text-sm font-medium shadow-sm">
          <Loader2 className="size-4 animate-spin text-[#16232A]" aria-hidden="true" />
          Verifying cryptographic signing room...
        </div>
      </div>
    );
  }

  // Error / Invalid / Voided Link State
  if (envelopeQuery.isError || !payload) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-[#E9EEEA] p-6 text-[#16232A]">
        <div className="w-full max-w-md rounded-3xl border border-[#CCD5D0] bg-white p-8 text-center shadow-sm">
          <div className="mx-auto mb-5 flex justify-center">
            <Lockup />
          </div>
          <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-[#FFE5D5] text-[#16232A]">
            <Lock className="size-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold text-[#16232A]">
            Signing Link Unavailable
          </h1>
          <p className="mt-2 text-sm text-[#5B6B70]">
            This agreement link may be invalid, voided by the sender, or expired. Contact your Rain representative for a fresh signing invitation.
          </p>
        </div>
      </div>
    );
  }

  const pageFields = payload.fields_for_signer.filter((f) => f.page === activePage);
  const progressPct =
    requiredFields.length > 0
      ? Math.round((completedRequiredCount / requiredFields.length) * 100)
      : hasCapturedSignature
        ? 100
        : 0;

  return (
    <div className="min-h-dvh bg-[#E9EEEA] text-[#16232A]">
      {/* Sticky Editorial Top Bar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#16232A] text-white shadow-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-4">
            <Lockup tone="white" />
            <div className="hidden h-7 w-px bg-white/15 sm:block" aria-hidden="true" />
            <div className="min-w-0">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#C7DF4E]">
                Elephant Sign · Rain
              </div>
              <div className="truncate font-display text-sm font-bold text-white sm:text-base">
                {payload.title}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#E9EEEA]/80">
                <span>Signatory: {payload.signer.name}</span>
                {payload.company_name ? <span>| {payload.company_name}</span> : null}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => copyToClipboard(payload.document_sha256, 'Document SHA-256')}
              title={`Click to copy full Document SHA-256: ${payload.document_sha256}`}
              className="hidden items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 font-mono text-[11px] text-[#E9EEEA] hover:bg-white/15 md:inline-flex"
            >
              <ShieldCheck className="size-3.5 text-[#C7DF4E]" aria-hidden="true" />
              SHA-256 Verified
            </button>

            {!isAlreadySigned ? (
              <>
                <div className="flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs">
                  <span className="font-mono text-[11px] font-semibold text-[#C7DF4E]">
                    {completedRequiredCount}/{requiredFields.length}
                  </span>
                  <span className="hidden text-[11px] text-[#E9EEEA] sm:inline">
                    required fields
                  </span>
                </div>

                {canSubmit ? (
                  <button
                    type="button"
                    disabled={completeMutation.isPending}
                    onClick={() => void handleCompleteAndSign()}
                    className="inline-flex h-10 items-center gap-2 rounded-full bg-[#C7DF4E] px-5 text-xs font-bold text-[#16232A] shadow-sm transition-all hover:brightness-95 disabled:opacity-50"
                  >
                    {completeMutation.isPending ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="size-4" aria-hidden="true" />
                    )}
                    Complete & Sign
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleJumpToNext}
                    className="inline-flex h-10 items-center gap-2 rounded-full bg-[#FF9A62] px-5 text-xs font-bold text-[#16232A] shadow-sm transition-all hover:brightness-95"
                  >
                    <ArrowDown className="size-3.5" aria-hidden="true" />
                    {nextIncompleteField ? 'Jump to Next Field' : 'Review & Sign'}
                  </button>
                )}
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#C7DF4E] px-4 py-1.5 text-xs font-bold text-[#16232A]">
                <CheckCircle2 className="size-4" aria-hidden="true" />
                Signed & Sealed
              </span>
            )}
          </div>
        </div>

        {/* Subtle Progress Track */}
        {!isAlreadySigned ? (
          <div className="h-1 w-full bg-white/10">
            <div
              className="h-full bg-[#C7DF4E] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        ) : null}
      </header>

      <main className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6">
        {/* SIGNED & SEALED HERO CARD */}
        {isAlreadySigned ? (
          <section className="overflow-hidden rounded-3xl border border-[#16232A] bg-white shadow-sm">
            <div className="bg-[#16232A] px-6 py-7 text-white sm:px-8">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3.5">
                  <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#C7DF4E] text-[#16232A]">
                    <Award className="size-6" aria-hidden="true" />
                  </div>
                  <div>
                    <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-[#C7DF4E]">
                      CRYPTOGRAPHICALLY SEALED
                    </div>
                    <h1 className="mt-1 font-display text-2xl font-bold text-white sm:text-3xl">
                      Agreement Signed & Sealed
                    </h1>
                    <p className="mt-1 text-sm text-[#E9EEEA]/85">
                      Executed by <strong>{payload.signer.name}</strong> ({payload.signer.role}) on{' '}
                      {formatSignTimestamp(
                        completionResult?.signed_at ??
                          payload.signer.signed_at ??
                          payload.completed_at,
                      )}
                      .
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`/api/public/sign/${encodeURIComponent(token)}/sealed-pdf`}
                    download
                    className="inline-flex h-11 items-center gap-2 rounded-full bg-[#C7DF4E] px-5 text-xs font-bold text-[#16232A] no-underline shadow-sm transition-all hover:brightness-95"
                  >
                    <Download className="size-4" aria-hidden="true" />
                    Download Sealed PDF
                  </a>
                  {activeCertificate ? (
                    <>
                      <button
                        type="button"
                        onClick={() => downloadCertificateHtml(activeCertificate)}
                        className="inline-flex h-11 items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-4 text-xs font-semibold text-white hover:bg-white/20"
                      >
                        <Download className="size-4" aria-hidden="true" />
                        Certificate HTML
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadCertificateJson(activeCertificate)}
                        className="inline-flex h-11 items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-4 text-xs font-semibold text-white hover:bg-white/20"
                      >
                        JSON Proof
                      </button>
                      <button
                        type="button"
                        onClick={() => window.print()}
                        className="inline-flex h-11 items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-4 text-xs font-semibold text-white hover:bg-white/20"
                      >
                        <Printer className="size-4" aria-hidden="true" />
                        Print
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="grid gap-4 p-6 sm:grid-cols-2 sm:p-8">
              <div className="rounded-2xl border border-[#CCD5D0] bg-[#E9EEEA]/40 p-4">
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#5B6B70]">
                  <span>Document SHA-256</span>
                  <button
                    type="button"
                    onClick={() =>
                      copyToClipboard(
                        completionResult?.document_sha256 ?? payload.document_sha256,
                        'Document SHA-256',
                      )
                    }
                    className="inline-flex items-center gap-1 text-[#16232A] hover:underline"
                  >
                    <Copy className="size-3" aria-hidden="true" />
                    Copy
                  </button>
                </div>
                <code className="mt-1.5 block break-all text-xs font-semibold text-[#16232A]">
                  {completionResult?.document_sha256 ?? payload.document_sha256}
                </code>
              </div>

              <div className="rounded-2xl border border-[#CCD5D0] bg-[#EEF5C7]/60 p-4">
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#16232A]">
                  <span>Completion Seal SHA-256</span>
                  {(completionResult?.completion_sha256 ?? payload.completion_sha256) ? (
                    <button
                      type="button"
                      onClick={() =>
                        copyToClipboard(
                          (completionResult?.completion_sha256 ?? payload.completion_sha256)!,
                          'Completion Seal SHA-256',
                        )
                      }
                      className="inline-flex items-center gap-1 text-[#16232A] hover:underline"
                    >
                      <Copy className="size-3" aria-hidden="true" />
                      Copy
                    </button>
                  ) : null}
                </div>
                <code className="mt-1.5 block break-all text-xs font-semibold text-[#16232A]">
                  {completionResult?.completion_sha256 ??
                    payload.completion_sha256 ??
                    'Awaiting remaining co-signatories to compute final seal'}
                </code>
              </div>

              {(adoptedSignature?.dataUrl ?? payload.signer.signature_data_url) ? (
                <div className="flex items-center justify-between gap-4 rounded-2xl border border-[#CCD5D0] bg-white p-4 sm:col-span-2">
                  <div>
                    <div className="text-xs font-bold text-[#16232A]">Recorded Signature Proof</div>
                    <p className="mt-0.5 text-xs text-[#5B6B70]">
                      EU eIDAS & US ESIGN electronic consent verified and bound to this agreement hash.
                    </p>
                  </div>
                  <img
                    src={(adoptedSignature?.dataUrl ?? payload.signer.signature_data_url)!}
                    alt={`Recorded signature of ${payload.signer.name}`}
                    className="max-h-14 max-w-[200px] rounded-lg border border-[#E9EEEA] bg-white p-1.5 object-contain"
                  />
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {/* Sender Personal Note & Multi-Signer Status */}
        {!isAlreadySigned && (payload.message || payload.other_signers.length > 0) ? (
          <section className="flex flex-col gap-3 rounded-3xl border border-[#CCD5D0] bg-white p-5 shadow-xs">
            {payload.message ? (
              <div className="text-sm text-[#16232A]">
                <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]">
                  Message from Rain
                </div>
                <p className="mt-1 leading-relaxed">{payload.message}</p>
              </div>
            ) : null}

            {payload.other_signers.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-[#E9EEEA] pt-3 text-xs text-[#5B6B70]">
                <Users className="size-3.5 text-[#16232A]" aria-hidden="true" />
                <span className="font-semibold text-[#16232A]">Co-Signatories:</span>
                {payload.other_signers.map((other, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#E9EEEA] px-2.5 py-0.5 text-[11px] font-medium text-[#16232A]"
                  >
                    {other.name} ({other.role})
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.2 text-[10px] font-bold uppercase',
                        other.status === 'signed'
                          ? 'bg-[#C7DF4E] text-[#16232A]'
                          : 'bg-white text-[#5B6B70]',
                      )}
                    >
                      {other.status}
                    </span>
                  </span>
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Interactive Paper Document Sheet with Assigned Fields */}
        <DocumentPaper
          title={payload.title}
          companyName={payload.company_name}
          documentMarkdown={payload.document_markdown}
          pdfDataUrl={payload.pdf_data_url}
          pdfFilename={payload.pdf_filename}
          documentSha256={payload.document_sha256}
          status={isAlreadySigned ? 'signed' : payload.status}
          activePage={activePage}
          onPageChange={setActivePage}
        >
          {pageFields.map((field) => {
            const val = fieldValues[field.id];
            const filled = isFieldFilled(field, val);
            const highlighted = highlightedFieldId === field.id;
            const hasImageVal =
              typeof val === 'string' &&
              (val.startsWith('data:image/png;base64,') ||
                val.startsWith('data:image/svg+xml;base64,'));

            return (
              <div
                key={field.id}
                ref={(node) => {
                  fieldRefs.current[field.id] = node;
                }}
                data-sign-field-node="true"
                style={{
                  left: `${field.x_pct}%`,
                  top: `${field.y_pct}%`,
                  width: `${field.width_pct}%`,
                  minHeight: `${field.height_pct}%`,
                }}
                className={cn(
                  'absolute z-10 flex flex-col justify-between rounded-xl border-2 px-2.5 py-1.5 transition-all',
                  filled
                    ? 'border-[#16232A] bg-[#EEF5C7]/92 text-[#16232A]'
                    : 'border-[#FF9A62] bg-[#FFE5D5]/95 text-[#16232A] shadow-md',
                  highlighted ? 'ring-4 ring-[#FF9A62]/60' : '',
                )}
              >
                <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-[#16232A]">
                  <span className="truncate">
                    {field.label}
                    {field.required ? ' *' : ''}
                  </span>
                  {filled ? (
                    <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-[#16232A] text-[#C7DF4E]">
                      <Check className="size-2.5" aria-hidden="true" />
                    </span>
                  ) : null}
                </div>

                {/* Signature or Initials Field */}
                {field.kind === 'signature' || field.kind === 'initials' ? (
                  <button
                    type="button"
                    disabled={isAlreadySigned}
                    onClick={() => setPadModalField(field)}
                    className="mt-1 flex min-h-[38px] w-full items-center justify-center rounded-lg bg-white/85 px-2 py-1 text-center transition-colors hover:bg-white disabled:cursor-default"
                  >
                    {hasImageVal ? (
                      <img
                        src={val as string}
                        alt={field.label}
                        className="max-h-14 max-w-full object-contain"
                      />
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#16232A]">
                        {field.kind === 'initials' ? (
                          <FileSignature className="size-3.5" aria-hidden="true" />
                        ) : (
                          <PenTool className="size-3.5" aria-hidden="true" />
                        )}
                        {field.kind === 'initials' ? 'Click to Initial' : 'Click to Sign'}
                      </span>
                    )}
                  </button>
                ) : null}

                {/* Date Field */}
                {field.kind === 'date' ? (
                  <input
                    type="date"
                    aria-label={field.label}
                    disabled={isAlreadySigned}
                    value={typeof val === 'string' ? val : ''}
                    onChange={(e) =>
                      setFieldValues((prev) => ({ ...prev, [field.id]: e.target.value }))
                    }
                    className="mt-1 h-8 w-full rounded-lg border border-[#16232A]/25 bg-white px-2 font-mono text-xs font-semibold text-[#16232A] disabled:bg-white/75"
                  />
                ) : null}

                {/* Text / Title Field */}
                {field.kind === 'text' ? (
                  <input
                    type="text"
                    aria-label={field.label}
                    disabled={isAlreadySigned}
                    value={typeof val === 'string' ? val : ''}
                    onChange={(e) =>
                      setFieldValues((prev) => ({ ...prev, [field.id]: e.target.value }))
                    }
                    placeholder={`Enter ${field.label}`}
                    className="mt-1 h-8 w-full rounded-lg border border-[#16232A]/25 bg-white px-2.5 text-xs font-medium text-[#16232A] placeholder:text-[#5B6B70]/70 disabled:bg-white/75"
                  />
                ) : null}

                {/* Checkbox Field */}
                {field.kind === 'checkbox' ? (
                  <label className="mt-1 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-white/85 px-2.5 py-1.5 text-xs font-semibold text-[#16232A]">
                    <input
                      type="checkbox"
                      disabled={isAlreadySigned}
                      checked={val === true}
                      onChange={(e) =>
                        setFieldValues((prev) => ({ ...prev, [field.id]: e.target.checked }))
                      }
                      className="size-4 accent-[#16232A]"
                    />
                    <span>{val === true ? 'Confirmed' : 'Check to confirm'}</span>
                  </label>
                ) : null}
              </div>
            );
          })}
        </DocumentPaper>

        {/* ELECTRONIC SIGNATURE DISCLOSURE & FINAL SUBMIT */}
        {!isAlreadySigned ? (
          <section
            ref={consentSectionRef}
            className="rounded-3xl border border-[#16232A] bg-white p-6 shadow-sm sm:p-8"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#5B6B70]">
                  ESIGN ACT & EU eIDAS ELECTRONIC DISCLOSURE
                </div>
                <h2 className="mt-1 font-display text-xl font-bold text-[#16232A]">
                  Confirm & Execute Agreement
                </h2>
              </div>
              <span className="rounded-full bg-[#E9EEEA] px-3 py-1 font-mono text-xs font-semibold text-[#16232A]">
                {completedRequiredCount} / {requiredFields.length} required fields complete
              </span>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-[#5B6B70]">
              By executing this agreement electronically through Elephant Sign · Rain, you confirm that you have reviewed the full text of &ldquo;{payload.title}&rdquo;, have corporate authority to sign on behalf of your organization, and consent to conduct this transaction electronically under the U.S. ESIGN Act (15 U.S.C. 7001) and EU Regulation 910/2014 (eIDAS). Your signature, UTC timestamp, truncated network prefix, and SHA-256 cryptographic hashes will be permanently sealed in the Certificate of Completion.
            </p>

            <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-2xl border border-[#CCD5D0] bg-[#E9EEEA]/45 p-4 text-sm text-[#16232A] transition-colors hover:border-[#16232A]">
              <input
                id="esign-legal-consent"
                type="checkbox"
                checked={consentAccepted}
                onChange={(e) => {
                  setConsentAccepted(e.target.checked);
                  setSubmitError(null);
                }}
                className="mt-0.5 size-4 shrink-0 accent-[#16232A]"
              />
              <span className="text-xs font-medium leading-relaxed">
                I agree to be legally bound by this agreement and consent to execute it electronically using my adopted signature above.
              </span>
            </label>

            {submitError ? (
              <div
                role="alert"
                className="mt-4 flex items-center gap-2 rounded-2xl border border-[#B42318]/30 bg-[#FDECEA] px-4 py-3 text-xs font-medium text-[#B42318]"
              >
                <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                <span>{submitError}</span>
              </div>
            ) : null}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-[#E9EEEA] pt-5">
              <div className="text-xs text-[#5B6B70]">
                {!hasCapturedSignature ? (
                  <span>Click any Signature box on the document to draw or type your signature.</span>
                ) : !allRequiredDone ? (
                  <span>
                    Next required field:{' '}
                    <strong className="text-[#16232A]">{nextIncompleteField?.label}</strong>
                  </span>
                ) : !consentAccepted ? (
                  <span>Check the binding electronic consent box to enable sealing.</span>
                ) : (
                  <span className="font-semibold text-[#16232A]">
                    Ready to seal with tamper-evident SHA-256 completion proof.
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                {!allRequiredDone || !hasCapturedSignature ? (
                  <Button variant="secondary" onClick={handleJumpToNext}>
                    Jump to Next Field
                  </Button>
                ) : null}
                <button
                  type="button"
                  disabled={!canSubmit || completeMutation.isPending}
                  onClick={() => void handleCompleteAndSign()}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[#C7DF4E] px-7 text-sm font-bold text-[#16232A] shadow-sm transition-all hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {completeMutation.isPending ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="size-4" aria-hidden="true" />
                  )}
                  {completeMutation.isPending ? 'Sealing Agreement...' : 'Complete & Sign'}
                </button>
              </div>
            </div>
          </section>
        ) : null}

        <footer className="pb-6 text-center font-mono text-[11px] text-[#5B6B70]">
          Secured by Elephant Sign · Rain | Cryptographic SHA-256 Document Integrity
        </footer>
      </main>

      {/* SIGNATURE PAD MODAL */}
      <Dialog
        open={Boolean(padModalField)}
        onOpenChange={(open) => {
          if (!open) setPadModalField(null);
        }}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {padModalField?.kind === 'initials' ? 'Adopt Your Initials' : 'Adopt Your Signature'}
            </DialogTitle>
            <DialogDescription>
              Draw with mouse or touch, type in calligraphic script, or upload a crisp signature image.
            </DialogDescription>
          </DialogHeader>

          {padModalField ? (
            <SignaturePad
              mode={padModalField.kind === 'initials' ? 'initials' : 'signature'}
              defaultName={payload.signer.name}
              initialSignatureUrl={
                typeof fieldValues[padModalField.id] === 'string'
                  ? (fieldValues[padModalField.id] as string)
                  : adoptedSignature?.dataUrl ?? null
              }
              adoptLabel={
                padModalField.kind === 'initials' ? 'Stamp Initials on Agreement' : 'Stamp Signature on Agreement'
              }
              onAdopt={handleAdoptFromPad}
              onCancel={() => setPadModalField(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default PublicSignPage;
