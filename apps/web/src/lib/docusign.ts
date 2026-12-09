import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, armRequestDeadline, isClientError, isTimedOutError, messageForUi } from './api';
import { gtmV2Fetch } from './gtm-v2';

export type SignTemplateKind = 'nda' | 'msa' | 'order_form' | 'advisory_sow' | 'custom_pdf';
export type SignEnvelopeStatus = 'draft' | 'sent' | 'viewed' | 'signed' | 'voided';
export type SignRecipientStatus = 'pending' | 'viewed' | 'signed';
export type SignSignatureType = 'drawn' | 'typed' | 'uploaded';
export type SignFieldKind = 'signature' | 'initials' | 'date' | 'text' | 'checkbox';

export type SignEventType =
  | 'envelope.created'
  | 'envelope.updated'
  | 'envelope.sent'
  | 'envelope.voided'
  | 'envelope.ai_drafted'
  | 'recipient.viewed'
  | 'recipient.signed'
  | 'envelope.completed';

export interface SignRecipient {
  id: string;
  name: string;
  email: string;
  role: string;
  order: number;
  status: SignRecipientStatus;
  token: string | null;
  signed_at: string | null;
  ip_prefix: string | null;
  user_agent: string | null;
  consent_accepted: boolean;
  signature_data_url: string | null;
  signature_type: SignSignatureType | null;
  typed_name: string | null;
}

export interface SignFieldPlacement {
  id: string;
  signer_id: string;
  kind: SignFieldKind;
  label: string;
  page: number;
  x_pct: number;
  y_pct: number;
  width_pct: number;
  height_pct: number;
  required: boolean;
  value: string | boolean | null;
}

export interface SignEnvelopeRecord {
  id: string;
  title: string;
  template_kind: SignTemplateKind;
  status: SignEnvelopeStatus;
  document_markdown: string;
  pdf_data_url: string | null;
  pdf_filename: string | null;
  document_sha256: string;
  completion_sha256: string | null;
  deal_id: string | null;
  company_name: string | null;
  deal_value_eur: number | null;
  signers: SignRecipient[];
  fields: SignFieldPlacement[];
  message: string;
  expires_at: string | null;
  created_by: string;
  created_at: string;
  sent_at: string | null;
  completed_at: string | null;
  updated_at: string;
}

export interface SignEventRecord {
  id: string;
  envelope_id: string;
  event_type: SignEventType;
  actor_name: string;
  actor_email: string | null;
  signer_id: string | null;
  ip_prefix: string | null;
  user_agent: string | null;
  detail: string;
  document_sha256: string;
  created_at: string;
}

export interface SignCertificateSignerEvidence {
  id: string;
  name: string;
  email: string;
  role: string;
  order: number;
  status: SignRecipientStatus;
  consent_accepted: boolean;
  signature_type: SignSignatureType | null;
  typed_name: string | null;
  signature_data_url: string | null;
  signed_at: string | null;
  ip_prefix: string | null;
  user_agent: string | null;
  proof_sha256: string | null;
}

export interface SignCertificateOfCompletion {
  certificate_id: string;
  envelope_id: string;
  title: string;
  template_kind: SignTemplateKind;
  status: SignEnvelopeStatus;
  company_name: string | null;
  deal_id: string | null;
  deal_value_eur: number | null;
  issuer: string;
  compliance_standard: string;
  document_sha256: string;
  completion_sha256: string | null;
  created_at: string;
  sent_at: string | null;
  completed_at: string | null;
  verified: boolean;
  signers: SignCertificateSignerEvidence[];
  events: SignEventRecord[];
}

export interface SignEnvelopesSummary {
  total: number;
  draft: number;
  sent: number;
  viewed: number;
  signed: number;
  voided: number;
  awaiting_signature: number;
  total_signed_value_eur: number;
  total_pipeline_value_eur: number;
  completion_rate_pct: number;
}

export interface SignEnvelopesListResponse {
  envelopes: SignEnvelopeRecord[];
  summary: SignEnvelopesSummary;
}

export interface SignEnvelopeDetailResponse {
  envelope: SignEnvelopeRecord;
  events: SignEventRecord[];
}

export interface SignRecipientInput {
  id?: string | undefined;
  name: string;
  email: string;
  role?: string | undefined;
  order?: number | undefined;
}

export interface CreateSignEnvelopeInput {
  title?: string | undefined;
  template_kind: SignTemplateKind;
  document_markdown?: string | undefined;
  pdf_data_url?: string | null | undefined;
  pdf_filename?: string | null | undefined;
  deal_id?: string | null | undefined;
  company_name?: string | null | undefined;
  deal_value_eur?: number | null | undefined;
  signers?: SignRecipientInput[] | undefined;
  fields?: SignFieldPlacement[] | undefined;
  message?: string | undefined;
  expires_at?: string | null | undefined;
}

export interface UpdateSignEnvelopeInput {
  title?: string | undefined;
  template_kind?: SignTemplateKind | undefined;
  document_markdown?: string | undefined;
  pdf_data_url?: string | null | undefined;
  pdf_filename?: string | null | undefined;
  deal_id?: string | null | undefined;
  company_name?: string | null | undefined;
  deal_value_eur?: number | null | undefined;
  signers?: SignRecipientInput[] | undefined;
  fields?: SignFieldPlacement[] | undefined;
  message?: string | undefined;
  expires_at?: string | null | undefined;
}

export interface SendSignEnvelopeResponse {
  envelope: SignEnvelopeRecord;
  events: SignEventRecord[];
  signing_urls: Array<{
    signer_id: string;
    name: string;
    email: string;
    token: string | null;
    path: string;
    url: string;
  }>;
}

export interface DraftSignAiInput {
  instructions?: string | undefined;
  company_name?: string | undefined;
  scope?: string | undefined;
  commercial_terms?: string | undefined;
  jurisdiction?: string | undefined;
  template_kind?: SignTemplateKind | undefined;
}

export interface DraftSignAiResponse {
  envelope: SignEnvelopeRecord;
  events: SignEventRecord[];
  document_markdown: string;
  model_used: string;
}

export interface PublicSignEnvelopePayload {
  envelope_id: string;
  title: string;
  template_kind: SignTemplateKind;
  status: SignEnvelopeStatus;
  company_name: string | null;
  document_markdown: string;
  pdf_data_url: string | null;
  pdf_filename: string | null;
  document_sha256: string;
  completion_sha256: string | null;
  message: string;
  sent_at: string | null;
  completed_at: string | null;
  expires_at: string | null;
  signer: {
    id: string;
    name: string;
    email: string;
    role: string;
    order: number;
    status: SignRecipientStatus;
    signed_at: string | null;
    signature_data_url: string | null;
    signature_type: SignSignatureType | null;
    typed_name: string | null;
    consent_accepted: boolean;
  };
  fields_for_signer: SignFieldPlacement[];
  other_signers: Array<{
    name: string;
    role: string;
    order: number;
    status: SignRecipientStatus;
    signed_at: string | null;
  }>;
  certificate: SignCertificateOfCompletion | null;
}

export interface CompletePublicSignatureInput {
  consent_accepted: boolean;
  signature_data_url: string;
  signature_type: SignSignatureType;
  typed_name?: string | undefined;
  field_values: Record<string, string | boolean>;
}

export interface CompletePublicSignatureResult {
  ok: true;
  envelope_status: SignEnvelopeStatus;
  document_sha256: string;
  completion_sha256: string | null;
  signed_at: string;
  certificate: SignCertificateOfCompletion;
}

export interface SignTemplateMeta {
  kind: SignTemplateKind;
  label: string;
  shortLabel: string;
  summary: string;
}

export const SIGN_TEMPLATE_META: readonly SignTemplateMeta[] = [
  {
    kind: 'nda',
    label: 'Mutual NDA',
    shortLabel: 'NDA',
    summary: 'Bilateral confidentiality for early discovery and architecture reviews.',
  },
  {
    kind: 'msa',
    label: 'Rain MSA',
    shortLabel: 'MSA',
    summary: 'Master framework covering IP, GDPR data processing, and liability caps.',
  },
  {
    kind: 'order_form',
    label: 'Enterprise Order Form',
    shortLabel: 'Order Form',
    summary: 'Annual Elephant Enterprise subscription schedule with SLA and payment terms.',
  },
  {
    kind: 'advisory_sow',
    label: 'Advisory SOW',
    shortLabel: 'Advisory SOW',
    summary: 'Milestone-based Rain advisory deliverables and commercial schedule.',
  },
  {
    kind: 'custom_pdf',
    label: 'Upload PDF',
    shortLabel: 'Custom PDF',
    summary: 'Upload any external PDF contract (up to 3 MB) and place signature fields.',
  },
];

export const signKeys = {
  all: ['gtm-v2', 'sign'] as const,
  envelopes: () => ['gtm-v2', 'sign', 'envelopes'] as const,
  envelope: (id: string) => ['gtm-v2', 'sign', 'envelope', id] as const,
  certificate: (id: string) => ['gtm-v2', 'sign', 'certificate', id] as const,
  publicEnvelope: (token: string) => ['public', 'sign', token] as const,
};

function shouldRetrySignQuery(count: number, error: unknown): boolean {
  if (isClientError(error) || isTimedOutError(error)) return false;
  return count < 1;
}

// ---------------------------------------------------------------------------
// Staff API Functions & TanStack Query Hooks (/api/v2/gtm/sign/*)
// ---------------------------------------------------------------------------

export function listSignEnvelopes(signal?: AbortSignal): Promise<SignEnvelopesListResponse> {
  return gtmV2Fetch<SignEnvelopesListResponse>('/sign/envelopes', signal ? { signal } : {});
}

export function getSignEnvelope(
  id: string,
  signal?: AbortSignal,
): Promise<SignEnvelopeDetailResponse> {
  return gtmV2Fetch<SignEnvelopeDetailResponse>(
    `/sign/envelopes/${encodeURIComponent(id)}`,
    signal ? { signal } : {},
  );
}

export function createSignEnvelope(
  input: CreateSignEnvelopeInput,
): Promise<SignEnvelopeDetailResponse> {
  return gtmV2Fetch<SignEnvelopeDetailResponse>('/sign/envelopes', {
    method: 'POST',
    body: input,
  });
}

export function updateSignEnvelope(
  id: string,
  input: UpdateSignEnvelopeInput,
): Promise<SignEnvelopeDetailResponse> {
  return gtmV2Fetch<SignEnvelopeDetailResponse>(`/sign/envelopes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  });
}

export function deleteSignEnvelope(id: string): Promise<{ ok: true; deleted_id: string }> {
  return gtmV2Fetch<{ ok: true; deleted_id: string }>(`/sign/envelopes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function sendSignEnvelope(id: string): Promise<SendSignEnvelopeResponse> {
  return gtmV2Fetch<SendSignEnvelopeResponse>(`/sign/envelopes/${encodeURIComponent(id)}/send`, {
    method: 'POST',
  });
}

export function voidSignEnvelope(
  id: string,
  reason?: string,
): Promise<SignEnvelopeDetailResponse> {
  return gtmV2Fetch<SignEnvelopeDetailResponse>(`/sign/envelopes/${encodeURIComponent(id)}/void`, {
    method: 'POST',
    body: reason ? { reason } : {},
  });
}

export function draftSignEnvelopeAi(
  id: string,
  input: DraftSignAiInput,
): Promise<DraftSignAiResponse> {
  return gtmV2Fetch<DraftSignAiResponse>(`/sign/envelopes/${encodeURIComponent(id)}/draft-ai`, {
    method: 'POST',
    body: input,
  });
}

export function getSignCertificate(
  id: string,
  signal?: AbortSignal,
): Promise<{ certificate: SignCertificateOfCompletion }> {
  return gtmV2Fetch<{ certificate: SignCertificateOfCompletion }>(
    `/sign/envelopes/${encodeURIComponent(id)}/certificate`,
    signal ? { signal } : {},
  );
}

export function useSignEnvelopes() {
  return useQuery({
    queryKey: signKeys.envelopes(),
    queryFn: ({ signal }) => listSignEnvelopes(signal),
    retry: shouldRetrySignQuery,
  });
}

export function useSignEnvelope(id: string | null) {
  return useQuery({
    queryKey: signKeys.envelope(id ?? ''),
    queryFn: ({ signal }) => getSignEnvelope(id ?? '', signal),
    enabled: Boolean(id),
    retry: shouldRetrySignQuery,
  });
}

export function useSignCertificate(id: string | null, enabled = true) {
  return useQuery({
    queryKey: signKeys.certificate(id ?? ''),
    queryFn: ({ signal }) => getSignCertificate(id ?? '', signal),
    enabled: Boolean(id) && enabled,
    retry: shouldRetrySignQuery,
  });
}

export function useCreateSignEnvelope() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateSignEnvelopeInput) => createSignEnvelope(input),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: signKeys.envelopes() });
      qc.setQueryData(signKeys.envelope(res.envelope.id), res);
    },
  });
}

export function useUpdateSignEnvelope() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateSignEnvelopeInput }) =>
      updateSignEnvelope(id, input),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: signKeys.envelopes() });
      qc.setQueryData(signKeys.envelope(res.envelope.id), res);
      void qc.invalidateQueries({ queryKey: signKeys.certificate(res.envelope.id) });
    },
  });
}

export function useDeleteSignEnvelope() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteSignEnvelope(id),
    onSuccess: (_res, id) => {
      void qc.invalidateQueries({ queryKey: signKeys.envelopes() });
      qc.removeQueries({ queryKey: signKeys.envelope(id) });
    },
  });
}

export function useSendSignEnvelope() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => sendSignEnvelope(id),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: signKeys.envelopes() });
      qc.setQueryData(signKeys.envelope(res.envelope.id), {
        envelope: res.envelope,
        events: res.events,
      });
      void qc.invalidateQueries({ queryKey: signKeys.certificate(res.envelope.id) });
    },
  });
}

export function useVoidSignEnvelope() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string | undefined }) =>
      voidSignEnvelope(id, reason),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: signKeys.envelopes() });
      qc.setQueryData(signKeys.envelope(res.envelope.id), res);
    },
  });
}

export function useDraftSignEnvelopeAi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: DraftSignAiInput }) =>
      draftSignEnvelopeAi(id, input),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: signKeys.envelopes() });
      qc.setQueryData(signKeys.envelope(res.envelope.id), {
        envelope: res.envelope,
        events: res.events,
      });
    },
  });
}

// ---------------------------------------------------------------------------
// Public Recipient API Functions & Hooks (/api/public/sign/:token)
// ---------------------------------------------------------------------------

function parsePublicSignError(status: number, payload: unknown): ApiError {
  if (payload && typeof payload === 'object') {
    const rec = payload as Record<string, unknown>;
    if (rec.error && typeof rec.error === 'object') {
      const nested = rec.error as Record<string, unknown>;
      return new ApiError(
        status,
        typeof nested.code === 'string' ? nested.code : `http_${status}`,
        messageForUi(nested.message),
        nested.details,
      );
    }
    if (typeof rec.error === 'string') {
      return new ApiError(
        status,
        typeof rec.code === 'string' ? rec.code : `http_${status}`,
        messageForUi(rec.error),
      );
    }
  }
  return new ApiError(status, `http_${status}`, 'Could not complete the e-signature request.');
}

async function publicSignFetch<T>(
  path: string,
  opts: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Vision-Request': '1',
    Accept: 'application/json',
  };
  const init: RequestInit = {
    method: opts.method ?? 'GET',
    headers,
    credentials: 'same-origin',
  };
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  const deadline = armRequestDeadline(opts.signal);
  init.signal = deadline.signal;

  try {
    const res = await fetch(path, init);
    const text = await res.text();
    let payload: unknown;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = text;
      }
    }
    if (!res.ok) throw parsePublicSignError(res.status, payload);
    return payload as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError' && !deadline.expired()) throw err;
    throw new ApiError(
      0,
      'network',
      'Could not reach Elephant E-Signature. Check your connection and try again.',
      deadline.expired() ? { timedOut: true } : undefined,
    );
  } finally {
    deadline.clear();
  }
}

export function getPublicSignEnvelope(
  token: string,
  signal?: AbortSignal,
): Promise<PublicSignEnvelopePayload> {
  return publicSignFetch<PublicSignEnvelopePayload>(
    `/api/public/sign/${encodeURIComponent(token)}`,
    signal ? { signal } : {},
  );
}

export function completePublicSignEnvelope(
  token: string,
  payload: CompletePublicSignatureInput,
): Promise<CompletePublicSignatureResult> {
  return publicSignFetch<CompletePublicSignatureResult>(
    `/api/public/sign/${encodeURIComponent(token)}/complete`,
    {
      method: 'POST',
      body: payload,
    },
  );
}

export function usePublicSignEnvelope(token: string) {
  return useQuery({
    queryKey: signKeys.publicEnvelope(token),
    queryFn: ({ signal }) => getPublicSignEnvelope(token, signal),
    enabled: token.trim().length >= 12,
    retry: shouldRetrySignQuery,
  });
}

export function useCompletePublicSignEnvelope(token: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CompletePublicSignatureInput) =>
      completePublicSignEnvelope(token, payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: signKeys.publicEnvelope(token) });
    },
  });
}

// ---------------------------------------------------------------------------
// Formatting & Printable Certificate Download Helpers
// ---------------------------------------------------------------------------

export function formatEurValue(amount: number | null | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return 'No value';
  return new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatSignTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Pending';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(new Date(parsed)) + ' UTC';
}

export function generateClientId(prefix: string): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return `${prefix}_${hex}`;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function downloadCertificateJson(cert: SignCertificateOfCompletion): void {
  const safeName = cert.envelope_id.replace(/[^A-Za-z0-9_-]/g, '_');
  const blob = new Blob([JSON.stringify(cert, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerBlobDownload(blob, `elephant-certificate-${safeName}.json`);
}

export function downloadCertificateHtml(cert: SignCertificateOfCompletion): void {
  const safeName = cert.envelope_id.replace(/[^A-Za-z0-9_-]/g, '_');
  const signerRows = cert.signers
    .map((s) => {
      const sigImg =
        s.signature_data_url &&
        (s.signature_data_url.startsWith('data:image/png;base64,') ||
          s.signature_data_url.startsWith('data:image/svg+xml;base64,'))
          ? `<img src="${escapeHtml(s.signature_data_url)}" alt="Signature of ${escapeHtml(s.name)}" style="max-height:56px;max-width:220px;display:block;border:1px solid #CCD5D0;border-radius:8px;padding:4px;background:#FFFFFF;" />`
          : `<span style="color:#5B6B70;font-size:12px;">Not captured</span>`;
      return `
        <tr>
          <td style="padding:12px;border-bottom:1px solid #E9EEEA;vertical-align:top;">
            <div style="font-weight:600;color:#16232A;">${escapeHtml(s.name)}</div>
            <div style="font-size:12px;color:#5B6B70;">${escapeHtml(s.role)}</div>
            <div style="font-size:12px;color:#5B6B70;font-family:monospace;">${escapeHtml(s.email)}</div>
          </td>
          <td style="padding:12px;border-bottom:1px solid #E9EEEA;vertical-align:top;">
            ${sigImg}
            <div style="font-size:11px;color:#5B6B70;margin-top:6px;">Method: ${escapeHtml(s.signature_type ?? 'pending')} | Consent: ${s.consent_accepted ? 'Accepted' : 'Pending'}</div>
          </td>
          <td style="padding:12px;border-bottom:1px solid #E9EEEA;vertical-align:top;font-size:12px;color:#16232A;">
            <div><strong>Signed:</strong> ${escapeHtml(formatSignTimestamp(s.signed_at))}</div>
            <div><strong>Network:</strong> ${escapeHtml(s.ip_prefix ?? 'Protected')}</div>
            <div style="margin-top:4px;font-family:monospace;font-size:11px;color:#5B6B70;word-break:break-all;">Proof: ${escapeHtml(s.proof_sha256 ?? 'Pending')}</div>
          </td>
        </tr>`;
    })
    .join('\n');

  const eventRows = cert.events
    .map(
      (ev) => `
      <tr>
        <td style="padding:8px 12px;border-bottom:1px solid #E9EEEA;font-size:12px;font-family:monospace;color:#5B6B70;white-space:nowrap;">${escapeHtml(formatSignTimestamp(ev.created_at))}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #E9EEEA;font-size:12px;font-weight:600;color:#16232A;">${escapeHtml(ev.event_type)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #E9EEEA;font-size:12px;color:#16232A;">${escapeHtml(ev.actor_name)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #E9EEEA;font-size:12px;color:#5B6B70;">${escapeHtml(ev.detail)}</td>
      </tr>`,
    )
    .join('\n');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Certificate of Completion - ${escapeHtml(cert.title)}</title>
</head>
<body style="margin:0;padding:32px;background:#E9EEEA;color:#16232A;font-family:-apple-system,BlinkMacSystemFont,'Inter',sans-serif;">
  <div style="max-width:860px;margin:0 auto;background:#FFFFFF;border-radius:20px;border:1px solid #CCD5D0;overflow:hidden;">
    <div style="background:#16232A;color:#FFFFFF;padding:28px 32px;display:flex;justify-content:space-between;align-items:center;">
      <div>
        <div style="font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:#C7DF4E;font-family:monospace;">RAIN / ELEPHANT E-SIGNATURE AUTHORITY</div>
        <h1 style="margin:8px 0 4px;font-size:24px;color:#FFFFFF;">Certificate of Completion</h1>
        <div style="font-size:13px;color:#E9EEEA;">${escapeHtml(cert.title)}</div>
      </div>
      <div style="background:${cert.verified ? '#C7DF4E' : '#FF9A62'};color:#16232A;font-weight:700;font-size:12px;padding:8px 14px;border-radius:999px;">
        ${cert.verified ? 'SHA-256 VERIFIED SEAL' : escapeHtml(cert.status.toUpperCase())}
      </div>
    </div>
    <div style="padding:28px 32px;">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:24px;">
        <div style="background:#E9EEEA;padding:14px 16px;border-radius:12px;">
          <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#5B6B70;">Certificate ID</div>
          <div style="font-family:monospace;font-size:13px;font-weight:600;margin-top:4px;">${escapeHtml(cert.certificate_id)}</div>
        </div>
        <div style="background:#E9EEEA;padding:14px 16px;border-radius:12px;">
          <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#5B6B70;">Completed At</div>
          <div style="font-size:13px;font-weight:600;margin-top:4px;">${escapeHtml(formatSignTimestamp(cert.completed_at))}</div>
        </div>
      </div>

      <div style="border:1px solid #CCD5D0;border-radius:12px;padding:16px;margin-bottom:24px;">
        <div style="font-size:12px;font-weight:700;margin-bottom:8px;">Cryptographic Integrity Fingerprints</div>
        <div style="font-size:11px;color:#5B6B70;text-transform:uppercase;">Document SHA-256</div>
        <div style="font-family:monospace;font-size:12px;word-break:break-all;margin-bottom:10px;">${escapeHtml(cert.document_sha256)}</div>
        <div style="font-size:11px;color:#5B6B70;text-transform:uppercase;">Completion Seal SHA-256</div>
        <div style="font-family:monospace;font-size:12px;word-break:break-all;">${escapeHtml(cert.completion_sha256 ?? 'Pending final execution')}</div>
      </div>

      <h2 style="font-size:16px;margin:0 0 12px;">Signatory Evidence</h2>
      <table style="width:100%;border-collapse:collapse;margin-bottom:24px;">
        <thead>
          <tr style="background:#E9EEEA;text-align:left;font-size:11px;text-transform:uppercase;color:#5B6B70;">
            <th style="padding:10px 12px;">Signatory</th>
            <th style="padding:10px 12px;">Electronic Signature</th>
            <th style="padding:10px 12px;">Audit Proof</th>
          </tr>
        </thead>
        <tbody>${signerRows}</tbody>
      </table>

      <h2 style="font-size:16px;margin:0 0 12px;">Immutable Audit Trail</h2>
      <table style="width:100%;border-collapse:collapse;">
        <thead>
          <tr style="background:#E9EEEA;text-align:left;font-size:11px;text-transform:uppercase;color:#5B6B70;">
            <th style="padding:8px 12px;">Timestamp</th>
            <th style="padding:8px 12px;">Event</th>
            <th style="padding:8px 12px;">Actor</th>
            <th style="padding:8px 12px;">Detail</th>
          </tr>
        </thead>
        <tbody>${eventRows}</tbody>
      </table>

      <div style="margin-top:24px;padding-top:16px;border-top:1px solid #CCD5D0;font-size:11px;color:#5B6B70;">
        Issued by ${escapeHtml(cert.issuer)}. Compliance framework: ${escapeHtml(cert.compliance_standard)}.
      </div>
    </div>
  </div>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  triggerBlobDownload(blob, `elephant-certificate-${safeName}.html`);
}
