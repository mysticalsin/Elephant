import { sha256Hex } from '@vision/core';
import type { ActivityRecord, DealRecord } from '@vision/gtm-contract';
import type { Context } from 'hono';
import type { WorkersAiRunner } from '../deps.js';
import type { AppEnv, StaffUser } from '../types.js';
import {
  attachQuotaWarningHeader,
  checkProviderCircuit,
  enforceAiGovernance,
  isForbiddenByOwnership,
  ownerForbiddenResponse,
  recordAiSpend,
  recordProviderOutcome,
} from './governance.js';
import { buildSealedAgreementPdf } from './pdf-sealer.js';
import {
  appendAudit,
  DEFAULT_ELEPHANT_ORIGIN,
  deleteRecord,
  ensureSchema,
  getMeta,
  getRecord,
  listRecords,
  newPrefixedId,
  nowIso,
  putRecord,
  putRecordsBatch,
  randomChars,
  setMeta,
  type BatchRecordInput,
} from './store.js';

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
  owner_user_id?: string | null | undefined;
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

export interface CompletePublicSignaturePayload {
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

export class SignPublicError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'SignPublicError';
    this.status = status;
    this.code = code;
  }
}

type DocuSignAiBinding =
  | WorkersAiRunner
  | Ai
  | { run(model: string, input: Record<string, unknown>): Promise<unknown> };

const TOKEN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
const PDF_DATA_URL_PREFIX = 'data:application/pdf;base64,';
const MAX_PDF_BYTES = 3 * 1024 * 1024; // 3 MB
const MAX_SIGNATURE_BYTES = 512 * 1024; // 512 KB
const WORKERS_AI_LEGAL_MODEL = '@cf/meta/llama-3.1-8b-instruct';
const SIGN_SEEDED_META_KEY = '_sign_seeded_v1';

const VALID_TEMPLATE_KINDS: ReadonlySet<string> = new Set<SignTemplateKind>([
  'nda',
  'msa',
  'order_form',
  'advisory_sow',
  'custom_pdf',
]);

const VALID_FIELD_KINDS: ReadonlySet<string> = new Set<SignFieldKind>([
  'signature',
  'initials',
  'date',
  'text',
  'checkbox',
]);

const VALID_SIGNATURE_TYPES: ReadonlySet<string> = new Set<SignSignatureType>([
  'drawn',
  'typed',
  'uploaded',
]);

const SEEDED_VERIDIAN_SIGNATURE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 110" width="360" height="110">' +
  '<path d="M22 76 C 32 34, 48 24, 54 68 C 58 46, 74 28, 84 68 C 94 56, 108 50, 118 66 ' +
  'C 128 52, 146 50, 152 68 C 160 66, 172 30, 178 24 C 174 44, 170 68, 186 68 ' +
  'C 198 68, 208 52, 220 66 C 232 52, 248 48, 258 66 C 268 54, 286 50, 304 64 C 316 70, 330 62, 340 58" ' +
  'fill="none" stroke="#16232A" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<path d="M28 88 C 118 82, 232 80, 334 84" fill="none" stroke="#16232A" stroke-width="1.6" stroke-linecap="round" opacity="0.72"/>' +
  '</svg>';

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

const SEEDED_VERIDIAN_SIGNATURE_DATA_URL = `data:image/svg+xml;base64,${utf8ToBase64(SEEDED_VERIDIAN_SIGNATURE_SVG)}`;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function errorResponse(status: number, code: string, message: string): Response {
  return jsonResponse(
    {
      code,
      error: message,
      request_id: crypto.randomUUID(),
    },
    status,
  );
}

function sanitizeNoEmDashes(input: string): string {
  return input
    .replace(/\s*\u2014\s*/g, ', ')
    .replace(/\s*\u2013\s*/g, ' - ')
    .trim();
}

function formatEurPlain(amount: number | null | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return 'To be confirmed';
  return `EUR ${Math.round(amount).toLocaleString('en-US')}`;
}

function estimateBase64Bytes(base64Body: string): number {
  const cleaned = base64Body.replace(/\s+/g, '');
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

function validatePdfDataUrl(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined || raw === '') {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'PDF attachment must be a base64 data URL string.' };
  }
  const trimmed = raw.trim();
  if (!trimmed.startsWith(PDF_DATA_URL_PREFIX)) {
    return { ok: false, error: 'PDF attachment must start with data:application/pdf;base64,.' };
  }
  const b64 = trimmed.slice(PDF_DATA_URL_PREFIX.length);
  if (b64.length === 0 || !/^[A-Za-z0-9+/=\s]+$/.test(b64)) {
    return { ok: false, error: 'PDF attachment contains invalid base64 content.' };
  }
  const bytes = estimateBase64Bytes(b64);
  if (bytes > MAX_PDF_BYTES) {
    return { ok: false, error: 'PDF attachment exceeds the 3 MB maximum file size.' };
  }
  return { ok: true, value: trimmed };
}

function validateSignatureDataUrl(
  raw: unknown,
): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Signature image is required.' };
  }
  const trimmed = raw.trim();
  const isPng = trimmed.startsWith('data:image/png;base64,');
  const isSvg = trimmed.startsWith('data:image/svg+xml;base64,');
  if (!isPng && !isSvg) {
    return {
      ok: false,
      error: 'Signature must be a PNG or SVG base64 data URL.',
    };
  }
  const commaIdx = trimmed.indexOf(',');
  const b64 = trimmed.slice(commaIdx + 1);
  if (b64.length < 16 || !/^[A-Za-z0-9+/=\s]+$/.test(b64)) {
    return { ok: false, error: 'Signature image encoding is invalid.' };
  }
  const bytes = estimateBase64Bytes(b64);
  if (bytes > MAX_SIGNATURE_BYTES) {
    return { ok: false, error: 'Signature image exceeds the 512 KB limit.' };
  }
  return { ok: true, value: trimmed };
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.round(val * 100) / 100));
}

function isValidEmail(raw: string): boolean {
  const trimmed = raw.trim();
  return trimmed.length >= 5 && trimmed.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

export function buildRainAgreementTemplate(
  kind: SignTemplateKind,
  opts: {
    companyName?: string | null | undefined;
    dealValueEur?: number | null | undefined;
    scope?: string | null | undefined;
    commercialTerms?: string | null | undefined;
    jurisdiction?: string | null | undefined;
  } = {},
): { defaultTitle: string; markdown: string } {
  const counterparty = opts.companyName?.trim() || 'Counterparty Organization';
  const feeDisplay = formatEurPlain(opts.dealValueEur ?? null);
  const jurisdiction = opts.jurisdiction?.trim() || 'Paris, France';
  const scopeNote =
    opts.scope?.trim() ||
    'deployment of the Rain Elephant Enterprise platform, guided onboarding, and executive advisory support';
  const paymentNote =
    opts.commercialTerms?.trim() ||
    'Invoices are payable net thirty (30) calendar days from issue date via SEPA wire transfer in Euros.';

  if (kind === 'nda') {
    return {
      defaultTitle: `Rain x ${counterparty} Mutual NDA`,
      markdown: [
        `# Mutual Non-Disclosure Agreement`,
        ``,
        `**Between:** Rain SAS, a simplified joint-stock company organized under the laws of France, operator of the Elephant Enterprise platform ("Rain"), and **${counterparty}** ("Counterparty").`,
        ``,
        `## 1. Purpose and Scope`,
        `The Parties intend to explore and evaluate a strategic commercial and technology partnership covering ${scopeNote} (the "Purpose"). In connection with the Purpose, each Party may disclose proprietary technical, commercial, financial, and customer information to the other.`,
        ``,
        `## 2. Definition of Confidential Information`,
        `"Confidential Information" means all non-public information disclosed by a Party ("Disclosing Party") to the other Party ("Receiving Party"), whether orally, electronically, or in writing, including software architecture, pricing schedules, roadmaps, commercial playbooks, customer datasets, and security documentation.`,
        ``,
        `## 3. Confidentiality Obligations and Standard of Care`,
        `The Receiving Party shall hold Confidential Information in strict confidence using no less than reasonable care, use such information solely for the Purpose, and limit access to employees, officers, and professional advisors who have a need to know and are bound by equivalent confidentiality duties.`,
        ``,
        `## 4. Exclusions`,
        `Confidential Information does not include information that: (a) is or becomes generally available to the public without breach of this Agreement; (b) was lawfully known to the Receiving Party prior to disclosure; (c) is independently developed without reference to the Disclosing Party's Confidential Information; or (d) is required to be disclosed by applicable law or court order with prompt prior notice.`,
        ``,
        `## 5. Term, Return of Materials, and Governing Law`,
        `This Agreement remains effective for three (3) years from the Effective Date, and confidentiality obligations survive for five (5) years following disclosure. Upon written request, the Receiving Party shall promptly return or securely destroy all copies. This Agreement is governed by the laws of France, with exclusive jurisdiction before the competent courts of ${jurisdiction}.`,
        ``,
        `## 6. Electronic Execution`,
        `Each Party agrees that electronic execution via Elephant Sign (Rain E-Signature) carries full legal effect under EU eIDAS and US ESIGN regulations.`,
      ].join('\n'),
    };
  }

  if (kind === 'msa') {
    return {
      defaultTitle: `Rain Master Services Agreement (${counterparty})`,
      markdown: [
        `# Rain Master Services Agreement`,
        ``,
        `**Service Provider:** Rain SAS ("Rain")`,
        `**Client:** ${counterparty} ("Client")`,
        `**Estimated Annual Contract Value:** ${feeDisplay}`,
        ``,
        `## 1. Services and Statements of Work`,
        `Rain shall provide Client with access to the Elephant Enterprise platform and related advisory deliverables as specified in one or more executed Order Forms or Statements of Work ("SOWs") covering ${scopeNote}.`,
        ``,
        `## 2. Fees, Taxes, and Payment Terms`,
        `Client shall pay the fees stated in each Order Form or SOW. ${paymentNote} All fees are stated exclusive of VAT and applicable indirect taxes.`,
        ``,
        `## 3. Intellectual Property Rights`,
        `Rain retains all right, title, and interest in the Elephant platform, underlying models, playbooks, and pre-existing methodologies. Upon full payment of applicable fees, Client receives a worldwide, non-exclusive license to use all deliverables created specifically for Client under an executed SOW.`,
        ``,
        `## 4. Data Protection and Security Governance`,
        `Rain processes personal data strictly on documented Client instructions in compliance with Regulation (EU) 2016/679 (GDPR). Tenant workspaces remain cryptographically isolated with tamper-evident audit logs and verified retention controls.`,
        ``,
        `## 5. Warranties and Limitation of Liability`,
        `Rain warrants that services will be performed in a professional manner consistent with industry standards. Except for breaches of confidentiality or willful misconduct, each Party's aggregate liability under this Agreement shall not exceed the fees paid or payable by Client in the twelve (12) months preceding the claim.`,
        ``,
        `## 6. Term, Termination, and Governing Law`,
        `This Agreement commences on the Effective Date and continues until terminated by either Party on sixty (60) days written notice after completion of active Order Forms. Governed by the laws of France; exclusive venue in ${jurisdiction}.`,
      ].join('\n'),
    };
  }

  if (kind === 'advisory_sow') {
    return {
      defaultTitle: `Rain Advisory SOW (${counterparty})`,
      markdown: [
        `# Advisory Statement of Work`,
        ``,
        `**Prepared by:** Rain Advisory Practice`,
        `**Client:** ${counterparty}`,
        `**Engagement Investment:** ${feeDisplay}`,
        ``,
        `## 1. Engagement Objectives`,
        `Rain will partner directly with ${counterparty} leadership to execute ${scopeNote}, establishing measurable revenue velocity, governance controls, and repeatable commercial execution.`,
        ``,
        `## 2. Key Milestones and Deliverables`,
        `- **Phase 1 (Weeks 1 to 2): Architecture and Readiness Audit.** Commercial workflow baseline, security review checklist, and stakeholder alignment memo.`,
        `- **Phase 2 (Weeks 3 to 6): Live Production Rollout.** Workspace deployment, Rain skill playbooks configuration, CRM governance rules, and executive cockpit launch.`,
        `- **Phase 3 (Weeks 7 to 8): Enablement and Handover.** Operator certification workshops, KPI telemetry review, and 90-day expansion roadmap.`,
        ``,
        `## 3. Commercial Schedule`,
        `Total fixed advisory fee: **${feeDisplay}**, invoiced 50% upon signature and 50% upon Phase 2 production acceptance. ${paymentNote}`,
        ``,
        `## 4. Acceptance and Governance`,
        `Deliverables are deemed accepted within ten (10) business days of submission unless Client identifies material non-conformities in writing. Governed by the Rain Master Services Agreement and the courts of ${jurisdiction}.`,
      ].join('\n'),
    };
  }

  if (kind === 'custom_pdf') {
    return {
      defaultTitle: `Rain x ${counterparty} Custom Agreement`,
      markdown: [
        `# Custom Agreement Execution Cover Sheet`,
        ``,
        `**Issuer:** Rain SAS (Elephant Sign / Rain E-Signature)`,
        `**Counterparty:** ${counterparty}`,
        `**Commercial Reference Value:** ${feeDisplay}`,
        ``,
        `## Document Summary`,
        `This envelope binds the attached PDF agreement together with the cryptographic SHA-256 execution seal and immutable audit trail generated upon completion.`,
        ``,
        `## Binding Electronic Consent`,
        `By applying your signature and completing the assigned fields on this document, you confirm authority to bind ${counterparty} and agree to electronic execution under EU eIDAS and US ESIGN standards.`,
      ].join('\n'),
    };
  }

  // Default: 'order_form'
  return {
    defaultTitle: `Rain x ${counterparty} Enterprise Order Form`,
    markdown: [
      `# Rain Enterprise Order Form`,
      ``,
      `**Provider:** Rain SAS (Elephant Enterprise Platform)`,
      `**Customer:** ${counterparty}`,
      `**Annual Subscription Fee:** ${feeDisplay}`,
      ``,
      `## 1. Commercial Subscription Summary`,
      `- **Plan:** Elephant Enterprise Revenue & Governance Suite (Annual Commitment)`,
      `- **Scope:** ${scopeNote}`,
      `- **Included Seats:** Up to 50 operator seats with role-based access control and unlimited external signing rooms`,
      `- **Support & SLA:** 99.9% platform availability commitment with dedicated Rain enterprise architect channel`,
      ``,
      `## 2. Fees and Invoicing`,
      `Customer commits to the annual subscription fee of **${feeDisplay}** for an initial term of twelve (12) months commencing on the Execution Date. ${paymentNote}`,
      ``,
      `## 3. Renewal and Master Agreement Incorporation`,
      `This Order Form incorporates and is governed by the Rain Master Services Agreement. Subscriptions renew automatically for successive twelve (12) month periods unless either Party gives written non-renewal notice at least forty-five (45) days prior to the end of the current term.`,
      ``,
      `## 4. Security, Privacy, and Compliance`,
      `All Customer workspaces are protected with tenant-isolated storage, hash-chained audit logs, GDPR data subject controls, and cryptographic SHA-256 document sealing. Exclusive jurisdiction: ${jurisdiction}.`,
      ``,
      `## 5. Authorized Execution`,
      `Each signatory represents that they possess full corporate authority to bind their respective organization to this Order Form.`,
    ].join('\n'),
  };
}

export async function computeDocumentSha256(parts: {
  title: string;
  template_kind: string;
  document_markdown: string;
  pdf_data_url: string | null;
  pdf_filename: string | null;
}): Promise<string> {
  const pdfHash = parts.pdf_data_url ? await sha256Hex(parts.pdf_data_url) : 'no-pdf';
  const canonical = [
    'rain-elephant-esign-doc-v1',
    parts.title.trim(),
    parts.template_kind,
    parts.document_markdown,
    parts.pdf_filename ?? '',
    pdfHash,
  ].join('\n---\n');
  return sha256Hex(canonical);
}

async function computeSignerProofSha256(
  documentSha256: string,
  signer: SignRecipient,
  fields: readonly SignFieldPlacement[],
): Promise<string | null> {
  if (signer.status !== 'signed' || !signer.signed_at) return null;
  const signerFields = fields
    .filter((f) => f.signer_id === signer.id)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((f) => `${f.id}:${f.kind}:${String(f.value ?? '')}`);
  const sigHash = signer.signature_data_url ? await sha256Hex(signer.signature_data_url) : 'none';
  const canonical = [
    'rain-elephant-signer-proof-v1',
    documentSha256,
    signer.id,
    signer.email.toLowerCase(),
    signer.signed_at,
    String(signer.consent_accepted),
    signer.signature_type ?? 'none',
    signer.typed_name ?? '',
    signer.ip_prefix ?? 'unknown',
    sigHash,
    ...signerFields,
  ].join('|');
  return sha256Hex(canonical);
}

export async function computeCompletionSha256(
  envelope: SignEnvelopeRecord,
  events: readonly SignEventRecord[],
): Promise<string> {
  const sortedSigners = [...envelope.signers].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const signerProofs: string[] = [];
  for (const signer of sortedSigners) {
    const proof = await computeSignerProofSha256(envelope.document_sha256, signer, envelope.fields);
    signerProofs.push(
      `${signer.id}:${signer.email.toLowerCase()}:${signer.status}:${signer.signed_at ?? ''}:${String(signer.consent_accepted)}:${proof ?? 'unsigned'}`,
    );
  }
  const sortedEvents = [...events]
    .filter((e) => e.envelope_id === envelope.id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
    .map((e) => `${e.id}:${e.event_type}:${e.created_at}:${e.actor_email ?? ''}:${e.document_sha256}`);

  const canonical = [
    'rain-elephant-completion-seal-v1',
    envelope.id,
    envelope.document_sha256,
    ...signerProofs,
    'AUDIT_CHAIN',
    ...sortedEvents,
  ].join('\n');
  return sha256Hex(canonical);
}

async function listEnvelopeEvents(
  d1: D1Database,
  tenantId: string,
  envelopeId: string,
): Promise<SignEventRecord[]> {
  const all = await listRecords<SignEventRecord>(d1, tenantId, 'sign_events');
  return all
    .filter((ev) => ev.envelope_id === envelopeId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}

async function appendSignEvent(
  d1: D1Database,
  tenantId: string,
  input: Omit<SignEventRecord, 'id'>,
  isSample = false,
): Promise<SignEventRecord> {
  const record: SignEventRecord = {
    id: newPrefixedId('sev'),
    ...input,
  };
  await putRecord(d1, tenantId, 'sign_events', record.id, record, {
    isSample,
    createdAt: record.created_at,
    updatedAt: record.created_at,
  });
  return record;
}

async function buildCertificate(
  envelope: SignEnvelopeRecord,
  events: readonly SignEventRecord[],
  opts: { maskOtherSignerId?: string } = {},
): Promise<SignCertificateOfCompletion> {
  const signerEvidences: SignCertificateSignerEvidence[] = [];
  for (const signer of [...envelope.signers].sort((a, b) => a.order - b.order)) {
    const proof = await computeSignerProofSha256(envelope.document_sha256, signer, envelope.fields);
    const shouldMask =
      Boolean(opts.maskOtherSignerId) && signer.id !== opts.maskOtherSignerId;
    signerEvidences.push({
      id: signer.id,
      name: signer.name,
      email: shouldMask ? maskEmail(signer.email) : signer.email,
      role: signer.role,
      order: signer.order,
      status: signer.status,
      consent_accepted: signer.consent_accepted,
      signature_type: signer.signature_type,
      typed_name: signer.typed_name,
      signature_data_url: shouldMask ? null : signer.signature_data_url,
      signed_at: signer.signed_at,
      ip_prefix: shouldMask ? null : signer.ip_prefix,
      user_agent: shouldMask ? null : signer.user_agent,
      proof_sha256: proof,
    });
  }

  let verified = false;
  if (envelope.status === 'signed' && envelope.completion_sha256) {
    const recomputedDoc = await computeDocumentSha256(envelope);
    const recomputedSeal = await computeCompletionSha256(envelope, events);
    verified =
      recomputedDoc === envelope.document_sha256 &&
      recomputedSeal === envelope.completion_sha256;
  }

  const sanitizedEvents = opts.maskOtherSignerId
    ? events.map((ev) => ({
        ...ev,
        actor_email:
          ev.signer_id && ev.signer_id !== opts.maskOtherSignerId && ev.actor_email
            ? maskEmail(ev.actor_email)
            : ev.actor_email,
        ip_prefix:
          ev.signer_id && ev.signer_id !== opts.maskOtherSignerId ? null : ev.ip_prefix,
      }))
    : [...events];

  return {
    certificate_id: `cert_${envelope.id.replace(/^env_/, '')}`,
    envelope_id: envelope.id,
    title: envelope.title,
    template_kind: envelope.template_kind,
    status: envelope.status,
    company_name: envelope.company_name,
    deal_id: opts.maskOtherSignerId ? null : envelope.deal_id,
    deal_value_eur: opts.maskOtherSignerId ? null : envelope.deal_value_eur,
    issuer: 'Rain E-Signature / Elephant Sign Authority',
    compliance_standard: 'EU eIDAS (Regulation 910/2014) & US ESIGN Act (15 U.S.C. 7001)',
    document_sha256: envelope.document_sha256,
    completion_sha256: envelope.completion_sha256,
    created_at: envelope.created_at,
    sent_at: envelope.sent_at,
    completed_at: envelope.completed_at,
    verified,
    signers: signerEvidences,
    events: sanitizedEvents,
  };
}

function slugifySealedPdfFilename(title: string, fallbackId: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const safeFallback = fallbackId.replace(/[^A-Za-z0-9_-]/g, '-').toLowerCase() || 'agreement';
  return `${slug || safeFallback}-sealed.pdf`;
}

function buildEnvelopeSealedPdf(
  envelope: SignEnvelopeRecord,
  events: readonly SignEventRecord[],
  opts: { maskOtherSignerId?: string } = {},
): { bytes: Uint8Array; filename: string } {
  const sortedSigners = [...envelope.signers].sort((a, b) => a.order - b.order);
  const signers = sortedSigners.map((signer) => {
    const shouldMask = Boolean(opts.maskOtherSignerId) && signer.id !== opts.maskOtherSignerId;
    const signatureText =
      signer.status === 'signed'
        ? `/s/ ${signer.typed_name || signer.name} (${signer.signature_type ?? 'electronic'})`
        : 'Pending';
    return {
      name: signer.name,
      email: shouldMask ? maskEmail(signer.email) : signer.email,
      role: signer.role,
      status: signer.status,
      signedAt: signer.signed_at,
      ipPrefix: shouldMask ? null : signer.ip_prefix,
      signatureText,
    };
  });

  const mappedEvents = events.map((ev) => {
    const maskActorEmail =
      Boolean(opts.maskOtherSignerId) &&
      Boolean(ev.signer_id) &&
      ev.signer_id !== opts.maskOtherSignerId &&
      Boolean(ev.actor_email);
    const actorEmail = ev.actor_email
      ? maskActorEmail
        ? maskEmail(ev.actor_email)
        : ev.actor_email
      : null;
    return {
      action: ev.event_type,
      actor: actorEmail ? `${ev.actor_name} <${actorEmail}>` : ev.actor_name,
      createdAt: ev.created_at,
      detail: ev.detail,
    };
  });

  const sourcePdfBase64 =
    envelope.pdf_data_url && envelope.pdf_data_url.startsWith(PDF_DATA_URL_PREFIX)
      ? envelope.pdf_data_url.slice(PDF_DATA_URL_PREFIX.length)
      : null;

  const bytes = buildSealedAgreementPdf({
    envelopeId: envelope.id,
    title: envelope.title,
    counterparty: envelope.company_name?.trim() || 'Counterparty Organization',
    status: envelope.status,
    documentSha256: envelope.document_sha256,
    sealedSha256: envelope.completion_sha256,
    bodyMarkdown: envelope.document_markdown,
    signers,
    events: mappedEvents,
    sourcePdfBase64,
  });

  return {
    bytes,
    filename: slugifySealedPdfFilename(envelope.title, envelope.id),
  };
}

function normalizeSignersInput(
  rawSigners: unknown,
  existingSigners: readonly SignRecipient[] = [],
): SignRecipient[] {
  if (!Array.isArray(rawSigners)) return [...existingSigners];
  const existingById = new Map(existingSigners.map((s) => [s.id, s]));
  const result: SignRecipient[] = [];

  for (let idx = 0; idx < rawSigners.length; idx += 1) {
    const item = rawSigners[idx];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    const email = typeof obj.email === 'string' ? obj.email.trim().toLowerCase() : '';
    if (!name && !email) continue;
    const rawId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : newPrefixedId('sgn');
    const prev = existingById.get(rawId);
    const role =
      typeof obj.role === 'string' && obj.role.trim()
        ? obj.role.trim()
        : prev?.role || 'Authorized Signatory';
    const order =
      typeof obj.order === 'number' && Number.isFinite(obj.order) && obj.order >= 1
        ? Math.floor(obj.order)
        : idx + 1;

    result.push({
      id: rawId,
      name: name || email.split('@')[0] || 'Signer',
      email,
      role,
      order,
      status: prev?.status ?? 'pending',
      token: prev?.token ?? null,
      signed_at: prev?.signed_at ?? null,
      ip_prefix: prev?.ip_prefix ?? null,
      user_agent: prev?.user_agent ?? null,
      consent_accepted: prev?.consent_accepted ?? false,
      signature_data_url: prev?.signature_data_url ?? null,
      signature_type: prev?.signature_type ?? null,
      typed_name: prev?.typed_name ?? null,
    });
  }

  return result;
}

function normalizeFieldsInput(
  rawFields: unknown,
  signers: readonly SignRecipient[],
  existingFields: readonly SignFieldPlacement[] = [],
): SignFieldPlacement[] {
  if (!Array.isArray(rawFields)) return [...existingFields];
  const signerIds = new Set(signers.map((s) => s.id));
  const fallbackSignerId = signers[0]?.id ?? '';
  const result: SignFieldPlacement[] = [];

  for (const item of rawFields) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawKind = typeof obj.kind === 'string' ? obj.kind : 'signature';
    const kind: SignFieldKind = VALID_FIELD_KINDS.has(rawKind)
      ? (rawKind as SignFieldKind)
      : 'signature';
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : newPrefixedId('fld');
    const requestedSignerId = typeof obj.signer_id === 'string' ? obj.signer_id.trim() : '';
    const signerId = signerIds.has(requestedSignerId)
      ? requestedSignerId
      : fallbackSignerId || requestedSignerId;
    if (!signerId) continue;

    const defaultLabel =
      kind === 'signature'
        ? 'Signature'
        : kind === 'initials'
          ? 'Initials'
          : kind === 'date'
            ? 'Date Signed'
            : kind === 'checkbox'
              ? 'Confirmed'
              : 'Title / Full Name';
    const defaultWidth =
      kind === 'signature'
        ? 32
        : kind === 'initials'
          ? 15
          : kind === 'date'
            ? 20
            : kind === 'checkbox'
              ? 18
              : 28;
    const defaultHeight =
      kind === 'signature' ? 9 : kind === 'initials' ? 8 : kind === 'checkbox' ? 5 : 6;

    const rawVal = obj.value;
    const value: string | boolean | null =
      typeof rawVal === 'string' || typeof rawVal === 'boolean' ? rawVal : null;

    result.push({
      id,
      signer_id: signerId,
      kind,
      label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim().slice(0, 80) : defaultLabel,
      page: typeof obj.page === 'number' && Number.isFinite(obj.page) && obj.page >= 1 ? Math.floor(obj.page) : 1,
      x_pct: clampNumber(obj.x_pct, 0, 92, 12),
      y_pct: clampNumber(obj.y_pct, 0, 94, 78),
      width_pct: clampNumber(obj.width_pct, 8, 60, defaultWidth),
      height_pct: clampNumber(obj.height_pct, 4, 24, defaultHeight),
      required: typeof obj.required === 'boolean' ? obj.required : true,
      value,
    });
  }

  return result;
}

function defaultStarterFieldsForSigner(signerId: string): SignFieldPlacement[] {
  return [
    {
      id: newPrefixedId('fld'),
      signer_id: signerId,
      kind: 'signature',
      label: 'Authorized Signature',
      page: 1,
      x_pct: 10,
      y_pct: 79,
      width_pct: 34,
      height_pct: 9,
      required: true,
      value: null,
    },
    {
      id: newPrefixedId('fld'),
      signer_id: signerId,
      kind: 'date',
      label: 'Date Signed',
      page: 1,
      x_pct: 66,
      y_pct: 80,
      width_pct: 22,
      height_pct: 7,
      required: true,
      value: null,
    },
  ];
}

/**
 * Idempotently seeds 4 authentic Rain e-signature agreements:
 * 1. `env_northwind_order` (sent, stable signing token `rain_northwind_order_demo_2026`, EUR 145,000)
 * 2. `env_veridian_nda` (signed, real SHA-256 document & completion seal + verifiable certificate)
 * 3. `env_helios_msa` (draft, EUR 210,000, ready for field placement, AI drafting, and send)
 * 4. `env_spendesk_dpa` (sent, stable signing token `rain_spendesk_dpa_sent_2026`, EUR 96,000, 3 fields)
 */
export async function seedDocuSignWorkspace(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
  opts?: { mergeMissing?: boolean },
): Promise<void> {
  await ensureSchema(d1);
  const existing = await listRecords<SignEnvelopeRecord>(d1, tenantId, 'sign_envelopes');
  if (!opts?.mergeMissing && existing.length > 0) {
    await setMeta(d1, tenantId, SIGN_SEEDED_META_KEY, '1');
    return;
  }

  const existingIds = new Set(existing.map((env) => env.id));
  const ts = (offsetMinutes: number) => nowIso(nowMs - offsetMinutes * 60_000);
  const expiresIso = nowIso(nowMs + 30 * 24 * 60 * 60_000);
  const seedBatch: BatchRecordInput[] = [];
  const queueEvent = (input: Omit<SignEventRecord, 'id'>): SignEventRecord => {
    const rec: SignEventRecord = { id: newPrefixedId('sev'), ...input };
    seedBatch.push({
      collection: 'sign_events',
      id: rec.id,
      data: rec,
      isSample: true,
      createdAt: rec.created_at,
      updatedAt: rec.created_at,
    });
    return rec;
  };

  // 1. Sent Enterprise Order Form (ready for immediate live signing room test!)
  if (!existingIds.has('env_northwind_order')) {
    const northwindTemplate = buildRainAgreementTemplate('order_form', {
      companyName: 'Northwind Cloud',
      dealValueEur: 145000,
      scope:
        'pan-European Elephant Enterprise deployment across 35 commercial seats, Rain Playbook Marketplace access, and native e-signature governance',
      commercialTerms:
        'Annual commitment of EUR 145,000 invoiced annually in advance, payable net thirty (30) days via SEPA transfer.',
      jurisdiction: 'Paris, France',
    });
    const northwindDocSha = await computeDocumentSha256({
      title: 'Rain x Northwind Cloud Enterprise Order Form',
      template_kind: 'order_form',
      document_markdown: northwindTemplate.markdown,
      pdf_data_url: null,
      pdf_filename: null,
    });
    const northwindSignerId = 'sgn_clara_northwind';
    const northwindEnvelope: SignEnvelopeRecord = {
      id: 'env_northwind_order',
      title: 'Rain x Northwind Cloud Enterprise Order Form',
      template_kind: 'order_form',
      status: 'sent',
      document_markdown: northwindTemplate.markdown,
      pdf_data_url: null,
      pdf_filename: null,
      document_sha256: northwindDocSha,
      completion_sha256: null,
      deal_id: null,
      company_name: 'Northwind Cloud',
      deal_value_eur: 145000,
      signers: [
        {
          id: northwindSignerId,
          name: 'Clara Lindqvist',
          email: 'clara@northwind.cloud',
          role: 'Chief Revenue Officer',
          order: 1,
          status: 'pending',
          token: 'rain_northwind_order_demo_2026',
          signed_at: null,
          ip_prefix: null,
          user_agent: null,
          consent_accepted: false,
          signature_data_url: null,
          signature_type: null,
          typed_name: null,
        },
      ],
      fields: [
        {
          id: 'fld_nw_sig',
          signer_id: northwindSignerId,
          kind: 'signature',
          label: 'Authorized Signature',
          page: 1,
          x_pct: 8,
          y_pct: 77,
          width_pct: 36,
          height_pct: 9,
          required: true,
          value: null,
        },
        {
          id: 'fld_nw_init',
          signer_id: northwindSignerId,
          kind: 'initials',
          label: 'Initials',
          page: 1,
          x_pct: 48,
          y_pct: 77,
          width_pct: 16,
          height_pct: 9,
          required: true,
          value: null,
        },
        {
          id: 'fld_nw_date',
          signer_id: northwindSignerId,
          kind: 'date',
          label: 'Date Signed',
          page: 1,
          x_pct: 68,
          y_pct: 78,
          width_pct: 24,
          height_pct: 7,
          required: true,
          value: null,
        },
        {
          id: 'fld_nw_title',
          signer_id: northwindSignerId,
          kind: 'text',
          label: 'Title & Signing Authority',
          page: 1,
          x_pct: 8,
          y_pct: 88,
          width_pct: 42,
          height_pct: 6,
          required: true,
          value: 'Chief Revenue Officer',
        },
      ],
      message:
        'Hi Clara, please review and execute the Rain x Northwind Cloud Enterprise Order Form to kick off onboarding next Monday.',
      expires_at: expiresIso,
      created_by: 'tony.walteur@gmail.com',
      created_at: ts(220),
      sent_at: ts(190),
      completed_at: null,
      updated_at: ts(190),
    };

    seedBatch.push({
      collection: 'sign_envelopes',
      id: northwindEnvelope.id,
      data: northwindEnvelope,
      isSample: true,
      createdAt: northwindEnvelope.created_at,
      updatedAt: northwindEnvelope.updated_at,
    });
    queueEvent({
      envelope_id: northwindEnvelope.id,
      event_type: 'envelope.created',
      actor_name: 'Tony Walteur',
      actor_email: 'tony.walteur@gmail.com',
      signer_id: null,
      ip_prefix: '10.0.0.0/24',
      user_agent: 'Elephant Sign',
      detail: 'Created Enterprise Order Form for Northwind Cloud (EUR 145,000).',
      document_sha256: northwindDocSha,
      created_at: ts(220),
    });
    queueEvent({
      envelope_id: northwindEnvelope.id,
      event_type: 'envelope.sent',
      actor_name: 'Tony Walteur',
      actor_email: 'tony.walteur@gmail.com',
      signer_id: northwindSignerId,
      ip_prefix: '10.0.0.0/24',
      user_agent: 'Elephant Sign',
      detail: 'Locked document SHA-256 and dispatched signing link to Clara Lindqvist.',
      document_sha256: northwindDocSha,
      created_at: ts(190),
    });
  }

  // 2. Signed Mutual NDA (full cryptographic SHA-256 seal + verifiable Certificate of Completion)
  if (!existingIds.has('env_veridian_nda')) {
    const veridianTemplate = buildRainAgreementTemplate('nda', {
      companyName: 'Veridian Logistics',
      scope:
        'evaluation of Rain Elephant commercial governance, multi-country freight revenue workflows, and security architecture',
      jurisdiction: 'Paris, France',
    });
    const veridianDocSha = await computeDocumentSha256({
      title: 'Rain x Veridian Logistics Mutual NDA',
      template_kind: 'nda',
      document_markdown: veridianTemplate.markdown,
      pdf_data_url: null,
      pdf_filename: null,
    });
    const veridianSignerId = 'sgn_marcus_veridian';
    const veridianSignedAt = ts(480);
    const veridianSignedDate = veridianSignedAt.slice(0, 10);

    const veridianEnvelope: SignEnvelopeRecord = {
      id: 'env_veridian_nda',
      title: 'Rain x Veridian Logistics Mutual NDA',
      template_kind: 'nda',
      status: 'signed',
      document_markdown: veridianTemplate.markdown,
      pdf_data_url: null,
      pdf_filename: null,
      document_sha256: veridianDocSha,
      completion_sha256: null,
      deal_id: null,
      company_name: 'Veridian Logistics',
      deal_value_eur: 82000,
      signers: [
        {
          id: veridianSignerId,
          name: 'Marcus Lindholm',
          email: 'm.lindholm@veridian-logistics.eu',
          role: 'General Counsel',
          order: 1,
          status: 'signed',
          token: 'rain_veridian_nda_sealed_2026',
          signed_at: veridianSignedAt,
          ip_prefix: '185.42.19.0/24',
          user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) Elephant-Signing-Room/1.0',
          consent_accepted: true,
          signature_data_url: SEEDED_VERIDIAN_SIGNATURE_DATA_URL,
          signature_type: 'drawn',
          typed_name: 'Marcus Lindholm',
        },
      ],
      fields: [
        {
          id: 'fld_ver_sig',
          signer_id: veridianSignerId,
          kind: 'signature',
          label: 'Authorized Signature',
          page: 1,
          x_pct: 10,
          y_pct: 79,
          width_pct: 36,
          height_pct: 9,
          required: true,
          value: SEEDED_VERIDIAN_SIGNATURE_DATA_URL,
        },
        {
          id: 'fld_ver_init',
          signer_id: veridianSignerId,
          kind: 'initials',
          label: 'Initials',
          page: 1,
          x_pct: 50,
          y_pct: 79,
          width_pct: 14,
          height_pct: 9,
          required: true,
          value: 'ML',
        },
        {
          id: 'fld_ver_date',
          signer_id: veridianSignerId,
          kind: 'date',
          label: 'Date Signed',
          page: 1,
          x_pct: 68,
          y_pct: 80,
          width_pct: 22,
          height_pct: 7,
          required: true,
          value: veridianSignedDate,
        },
      ],
      message: 'Mutual confidentiality agreement ahead of our joint technical architecture review.',
      expires_at: null,
      created_by: 'vincent.maquis@gmail.com',
      created_at: ts(720),
      sent_at: ts(660),
      completed_at: veridianSignedAt,
      updated_at: veridianSignedAt,
    };

    const veridianEvents: SignEventRecord[] = [
      queueEvent({
        envelope_id: veridianEnvelope.id,
        event_type: 'envelope.created',
        actor_name: 'Vincent Maquis',
        actor_email: 'vincent.maquis@gmail.com',
        signer_id: null,
        ip_prefix: '10.0.0.0/24',
        user_agent: 'Elephant Sign',
        detail: 'Created Mutual NDA for Veridian Logistics.',
        document_sha256: veridianDocSha,
        created_at: ts(720),
      }),
      queueEvent({
        envelope_id: veridianEnvelope.id,
        event_type: 'envelope.sent',
        actor_name: 'Vincent Maquis',
        actor_email: 'vincent.maquis@gmail.com',
        signer_id: veridianSignerId,
        ip_prefix: '10.0.0.0/24',
        user_agent: 'Elephant Sign',
        detail: 'Locked document SHA-256 and sent signing invitation to Marcus Lindholm.',
        document_sha256: veridianDocSha,
        created_at: ts(660),
      }),
      queueEvent({
        envelope_id: veridianEnvelope.id,
        event_type: 'recipient.viewed',
        actor_name: 'Marcus Lindholm',
        actor_email: 'm.lindholm@veridian-logistics.eu',
        signer_id: veridianSignerId,
        ip_prefix: '185.42.19.0/24',
        user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) Elephant-Signing-Room/1.0',
        detail: 'Marcus Lindholm opened the live signing room.',
        document_sha256: veridianDocSha,
        created_at: ts(505),
      }),
      queueEvent({
        envelope_id: veridianEnvelope.id,
        event_type: 'recipient.signed',
        actor_name: 'Marcus Lindholm',
        actor_email: 'm.lindholm@veridian-logistics.eu',
        signer_id: veridianSignerId,
        ip_prefix: '185.42.19.0/24',
        user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) Elephant-Signing-Room/1.0',
        detail: 'Marcus Lindholm accepted eIDAS/ESIGN electronic consent and applied drawn signature.',
        document_sha256: veridianDocSha,
        created_at: veridianSignedAt,
      }),
      queueEvent({
        envelope_id: veridianEnvelope.id,
        event_type: 'envelope.completed',
        actor_name: 'Elephant Sign (Rain E-Signature)',
        actor_email: null,
        signer_id: null,
        ip_prefix: null,
        user_agent: 'Elephant Sign Seal Engine',
        detail: 'All signatories completed. Tamper-evident SHA-256 completion seal computed.',
        document_sha256: veridianDocSha,
        created_at: ts(479),
      }),
    ];

    veridianEnvelope.completion_sha256 = await computeCompletionSha256(
      veridianEnvelope,
      veridianEvents,
    );
    seedBatch.push({
      collection: 'sign_envelopes',
      id: veridianEnvelope.id,
      data: veridianEnvelope,
      isSample: true,
      createdAt: veridianEnvelope.created_at,
      updatedAt: veridianEnvelope.updated_at,
    });
  }

  // 3. Draft Advisory MSA (ready for founders to drag/place fields, customize with AI, and send!)
  if (!existingIds.has('env_helios_msa')) {
    const heliosTemplate = buildRainAgreementTemplate('msa', {
      companyName: 'Helios Grid',
      dealValueEur: 210000,
      scope:
        'Rain multi-region commercial transformation, energy grid enterprise GTM architecture, and dedicated Elephant platform enablement',
      commercialTerms:
        'Annual framework fee of EUR 210,000 payable in quarterly installments of EUR 52,500 net thirty (30) days.',
      jurisdiction: 'Paris, France',
    });
    const heliosDocSha = await computeDocumentSha256({
      title: 'Rain Advisory Master Services Agreement (Helios Grid)',
      template_kind: 'msa',
      document_markdown: heliosTemplate.markdown,
      pdf_data_url: null,
      pdf_filename: null,
    });
    const heliosSignerId = 'sgn_elena_helios';
    const heliosEnvelope: SignEnvelopeRecord = {
      id: 'env_helios_msa',
      title: 'Rain Advisory Master Services Agreement (Helios Grid)',
      template_kind: 'msa',
      status: 'draft',
      document_markdown: heliosTemplate.markdown,
      pdf_data_url: null,
      pdf_filename: null,
      document_sha256: heliosDocSha,
      completion_sha256: null,
      deal_id: null,
      company_name: 'Helios Grid',
      deal_value_eur: 210000,
      signers: [
        {
          id: heliosSignerId,
          name: 'Elena Rostova',
          email: 'elena.rostova@heliosgrid.io',
          role: 'VP Strategy & Transformation',
          order: 1,
          status: 'pending',
          token: null,
          signed_at: null,
          ip_prefix: null,
          user_agent: null,
          consent_accepted: false,
          signature_data_url: null,
          signature_type: null,
          typed_name: null,
        },
      ],
      fields: [
        {
          id: 'fld_hel_sig',
          signer_id: heliosSignerId,
          kind: 'signature',
          label: 'Authorized Signature',
          page: 1,
          x_pct: 10,
          y_pct: 80,
          width_pct: 36,
          height_pct: 9,
          required: true,
          value: null,
        },
        {
          id: 'fld_hel_date',
          signer_id: heliosSignerId,
          kind: 'date',
          label: 'Date Signed',
          page: 1,
          x_pct: 64,
          y_pct: 81,
          width_pct: 24,
          height_pct: 7,
          required: true,
          value: null,
        },
      ],
      message:
        'Draft Master Services Agreement for Helios Grid transformation engagement. Customize clauses or field placements before sending.',
      expires_at: expiresIso,
      created_by: 'tony.walteur@gmail.com',
      created_at: ts(65),
      sent_at: null,
      completed_at: null,
      updated_at: ts(65),
    };

    seedBatch.push({
      collection: 'sign_envelopes',
      id: heliosEnvelope.id,
      data: heliosEnvelope,
      isSample: true,
      createdAt: heliosEnvelope.created_at,
      updatedAt: heliosEnvelope.updated_at,
    });
    queueEvent({
      envelope_id: heliosEnvelope.id,
      event_type: 'envelope.created',
      actor_name: 'Tony Walteur',
      actor_email: 'tony.walteur@gmail.com',
      signer_id: null,
      ip_prefix: '10.0.0.0/24',
      user_agent: 'Elephant Sign',
      detail: 'Prepared draft MSA for Helios Grid (EUR 210,000).',
      document_sha256: heliosDocSha,
      created_at: ts(65),
    });
  }

  // 4. Sent Spendesk Enterprise Pilot & GDPR DPA (ready to open in /esign/rain_spendesk_dpa_sent_2026)
  if (!existingIds.has('env_spendesk_dpa')) {
    const spendeskTemplate = buildRainAgreementTemplate('msa', {
      companyName: 'Spendesk',
      dealValueEur: 96000,
      scope:
        'EMEA RevOps outbound approval governance, GDPR Data Processing Addendum (EU SCCs & tenant-isolated storage), and executive closing rooms for 25 Spendesk commercial operators',
      commercialTerms:
        'Annual pilot-to-enterprise commitment of EUR 96,000 invoiced semi-annually net thirty (30) days via SEPA transfer.',
      jurisdiction: 'Paris, France',
    });
    const spendeskTitle = 'Rain x Spendesk Enterprise Pilot & DPA';
    const spendeskDocSha = await computeDocumentSha256({
      title: spendeskTitle,
      template_kind: 'msa',
      document_markdown: spendeskTemplate.markdown,
      pdf_data_url: null,
      pdf_filename: null,
    });
    const spendeskSignerId = 'sgn_thomas_spendesk';
    const spendeskEnvelope: SignEnvelopeRecord = {
      id: 'env_spendesk_dpa',
      title: spendeskTitle,
      template_kind: 'msa',
      status: 'sent',
      document_markdown: spendeskTemplate.markdown,
      pdf_data_url: null,
      pdf_filename: null,
      document_sha256: spendeskDocSha,
      completion_sha256: null,
      deal_id: 'deal_sample_spendesk',
      company_name: 'Spendesk',
      deal_value_eur: 96000,
      signers: [
        {
          id: spendeskSignerId,
          name: 'Thomas Mercier',
          email: 'thomas.mercier@spendesk.com',
          role: 'VP Sales EMEA',
          order: 1,
          status: 'pending',
          token: 'rain_spendesk_dpa_sent_2026',
          signed_at: null,
          ip_prefix: null,
          user_agent: null,
          consent_accepted: false,
          signature_data_url: null,
          signature_type: null,
          typed_name: null,
        },
      ],
      fields: [
        {
          id: 'fld_sp_sig',
          signer_id: spendeskSignerId,
          kind: 'signature',
          label: 'Authorized Signature',
          page: 1,
          x_pct: 8,
          y_pct: 78,
          width_pct: 36,
          height_pct: 9,
          required: true,
          value: null,
        },
        {
          id: 'fld_sp_date',
          signer_id: spendeskSignerId,
          kind: 'date',
          label: 'Date Signed',
          page: 1,
          x_pct: 48,
          y_pct: 79,
          width_pct: 22,
          height_pct: 7,
          required: true,
          value: null,
        },
        {
          id: 'fld_sp_dpa_check',
          signer_id: spendeskSignerId,
          kind: 'checkbox',
          label: 'GDPR DPA Annex Accepted',
          page: 1,
          x_pct: 73,
          y_pct: 80,
          width_pct: 20,
          height_pct: 6,
          required: true,
          value: null,
        },
      ],
      message:
        'Hi Thomas, please review and execute the Rain x Spendesk Enterprise Pilot & GDPR DPA so we can kick off your EMEA RevOps rollout.',
      expires_at: expiresIso,
      created_by: 'yanezsondagur@gmail.com',
      created_at: ts(150),
      sent_at: ts(120),
      completed_at: null,
      updated_at: ts(120),
    };

    seedBatch.push({
      collection: 'sign_envelopes',
      id: spendeskEnvelope.id,
      data: spendeskEnvelope,
      isSample: true,
      createdAt: spendeskEnvelope.created_at,
      updatedAt: spendeskEnvelope.updated_at,
    });
    queueEvent({
      envelope_id: spendeskEnvelope.id,
      event_type: 'envelope.created',
      actor_name: 'Yanez Sondagur',
      actor_email: 'yanezsondagur@gmail.com',
      signer_id: null,
      ip_prefix: '10.0.0.0/24',
      user_agent: 'Elephant Sign',
      detail: 'Created Enterprise Pilot & GDPR DPA for Spendesk (EUR 96,000).',
      document_sha256: spendeskDocSha,
      created_at: ts(150),
    });
    queueEvent({
      envelope_id: spendeskEnvelope.id,
      event_type: 'envelope.sent',
      actor_name: 'Yanez Sondagur',
      actor_email: 'yanezsondagur@gmail.com',
      signer_id: spendeskSignerId,
      ip_prefix: '10.0.0.0/24',
      user_agent: 'Elephant Sign',
      detail: 'Locked document SHA-256 and dispatched signing link to Thomas Mercier.',
      document_sha256: spendeskDocSha,
      created_at: ts(120),
    });
  }

  if (seedBatch.length > 0) {
    await putRecordsBatch(d1, tenantId, seedBatch);
  }
  await setMeta(d1, tenantId, SIGN_SEEDED_META_KEY, '1');
}

async function ensureDocuSignReady(d1: D1Database, tenantId: string, nowMs: number): Promise<void> {
  await ensureSchema(d1);
  const seededFlag = await getMeta(d1, tenantId, SIGN_SEEDED_META_KEY);
  if (seededFlag === '1') return;
  await seedDocuSignWorkspace(d1, tenantId, nowMs);
}

function extractAiText(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.response === 'string') return obj.response;
    if (typeof obj.text === 'string') return obj.text;
    const choices = obj.choices;
    if (Array.isArray(choices) && choices[0] && typeof choices[0] === 'object') {
      const msg = (choices[0] as Record<string, unknown>).message;
      if (msg && typeof msg === 'object' && typeof (msg as Record<string, unknown>).content === 'string') {
        return (msg as Record<string, unknown>).content as string;
      }
    }
  }
  return '';
}

async function generateLegalDraftMarkdown(opts: {
  envelope: SignEnvelopeRecord;
  instructions: string;
  companyName: string;
  scope: string;
  commercialTerms: string;
  jurisdiction: string;
  templateKind: SignTemplateKind;
  ai?: DocuSignAiBinding | undefined;
  circuitCtx?: { d1: D1Database; tenantId: string; nowMs: number } | undefined;
}): Promise<{ markdown: string; modelUsed: string }> {
  const baseTemplate = buildRainAgreementTemplate(opts.templateKind, {
    companyName: opts.companyName,
    dealValueEur: opts.envelope.deal_value_eur,
    scope: opts.scope,
    commercialTerms: opts.commercialTerms,
    jurisdiction: opts.jurisdiction,
  });

  if (opts.ai) {
    const circuitCheck = opts.circuitCtx
      ? await checkProviderCircuit(
          opts.circuitCtx.d1,
          opts.circuitCtx.tenantId,
          'workers_ai',
          opts.circuitCtx.nowMs,
        )
      : null;

    if (!circuitCheck?.open) {
      const systemPrompt = [
        'You are Senior Commercial Counsel for Rain SAS, operator of the Elephant Enterprise platform.',
        'Draft or refine crisp, executive-ready B2B legal agreement clauses in clean Markdown.',
        'STRICT RULES:',
        '- Always refer to the provider as Rain (or Rain SAS) and the platform as Elephant.',
        '- NEVER use em dashes or en dashes. Use commas, colons, or parentheses instead.',
        '- Return ONLY the clean Markdown document starting with a level-1 heading (# ...). No preamble or code fences.',
        '- Keep numbering clear (## 1. ..., ## 2. ...) and legally precise.',
      ].join('\n');

      const userPrompt = [
        `Agreement Title: ${opts.envelope.title}`,
        `Template Type: ${opts.templateKind}`,
        `Counterparty: ${opts.companyName}`,
        `Commercial Value: ${formatEurPlain(opts.envelope.deal_value_eur)}`,
        opts.scope ? `Scope: ${opts.scope}` : '',
        opts.commercialTerms ? `Commercial Terms: ${opts.commercialTerms}` : '',
        opts.jurisdiction ? `Governing Jurisdiction: ${opts.jurisdiction}` : '',
        opts.instructions ? `Counsel Instructions: ${opts.instructions}` : 'Refine and strengthen the clauses for enterprise procurement readiness.',
        '',
        'Current Agreement Draft:',
        opts.envelope.document_markdown.slice(0, 4500),
      ]
        .filter(Boolean)
        .join('\n');

      try {
        const runner = opts.ai as unknown as {
          run(model: string, input: Record<string, unknown>): Promise<unknown>;
        };
        const raw = await runner.run(WORKERS_AI_LEGAL_MODEL, {
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          max_tokens: 1400,
          temperature: 0.25,
        });
        const text = sanitizeNoEmDashes(
          extractAiText(raw)
            .replace(/^```(?:markdown|md)?\n?/i, '')
            .replace(/\n?```$/i, '')
            .trim(),
        );
        if (text.length >= 160 && text.includes('#')) {
          if (opts.circuitCtx) {
            await recordProviderOutcome(
              opts.circuitCtx.d1,
              opts.circuitCtx.tenantId,
              'workers_ai',
              true,
              WORKERS_AI_LEGAL_MODEL,
              opts.circuitCtx.nowMs,
            );
          }
          return { markdown: text, modelUsed: WORKERS_AI_LEGAL_MODEL };
        }
        if (opts.circuitCtx) {
          await recordProviderOutcome(
            opts.circuitCtx.d1,
            opts.circuitCtx.tenantId,
            'workers_ai',
            true,
            WORKERS_AI_LEGAL_MODEL,
            opts.circuitCtx.nowMs,
          );
        }
      } catch (err) {
        if (opts.circuitCtx) {
          await recordProviderOutcome(
            opts.circuitCtx.d1,
            opts.circuitCtx.tenantId,
            'workers_ai',
            false,
            err instanceof Error ? err.message : String(err),
            opts.circuitCtx.nowMs,
          );
        }
        // Fall back cleanly to structured legal clause builder below.
      }
    }
  }

  const customClauseSections: string[] = [baseTemplate.markdown];
  if (opts.instructions.trim()) {
    customClauseSections.push(
      '',
      '## Special Commercial Rider',
      `Pursuant to mutual commercial alignment with **${opts.companyName}**, the Parties incorporate the following tailored stipulations: ${sanitizeNoEmDashes(opts.instructions)}.`,
    );
  }
  return {
    markdown: sanitizeNoEmDashes(customClauseSections.join('\n')),
    modelUsed: 'rain-legal-clause-engine-v1',
  };
}

/**
 * Staff API handler for `/sign/*` paths under `/api/v2/gtm/sign/*`.
 * Returns `null` if the path does not belong to the DocuSign module.
 */
export async function handleDocuSignRoute(opts: {
  c: Context<AppEnv>;
  d1: D1Database;
  tenantId: string;
  user: StaffUser;
  method: string;
  path: string;
  nowMs: number;
  ai?: DocuSignAiBinding | undefined;
}): Promise<Response | null> {
  const { c, d1, tenantId, user, nowMs, ai } = opts;
  const method = opts.method.toUpperCase();
  const normalized = opts.path.replace(/^\/+|\/+$/g, '');
  const segs = normalized.split('/').filter(Boolean);

  if (segs[0] !== 'sign') return null;

  await ensureDocuSignReady(d1, tenantId, nowMs);
  const sub = segs.slice(1);
  const nowStr = nowIso(nowMs);
  const actorName = user.name?.trim() || user.email.split('@')[0] || 'Rain Operator';
  const reqOrigin = (() => {
    try {
      return new URL(c.req.url).origin;
    } catch {
      return DEFAULT_ELEPHANT_ORIGIN;
    }
  })();

  // GET /sign/envelopes
  if (sub.length === 1 && sub[0] === 'envelopes' && method === 'GET') {
    const allEnvelopes = await listRecords<SignEnvelopeRecord>(d1, tenantId, 'sign_envelopes');
    const envelopes = allEnvelopes.filter(
      (env) => !(env.status === 'draft' && isForbiddenByOwnership(user, env.owner_user_id)),
    );
    envelopes.sort((a, b) => b.updated_at.localeCompare(a.updated_at));

    let draft = 0;
    let sent = 0;
    let viewed = 0;
    let signed = 0;
    let voided = 0;
    let totalSignedValueEur = 0;
    let totalPipelineValueEur = 0;

    for (const env of envelopes) {
      if (env.status === 'draft') draft += 1;
      else if (env.status === 'sent') sent += 1;
      else if (env.status === 'viewed') viewed += 1;
      else if (env.status === 'signed') signed += 1;
      else if (env.status === 'voided') voided += 1;

      const val = typeof env.deal_value_eur === 'number' && Number.isFinite(env.deal_value_eur)
        ? env.deal_value_eur
        : 0;
      if (env.status === 'signed') totalSignedValueEur += val;
      if (env.status === 'sent' || env.status === 'viewed' || env.status === 'draft') {
        totalPipelineValueEur += val;
      }
    }

    const dispatched = sent + viewed + signed;
    const completionRatePct = dispatched > 0 ? Math.round((signed / dispatched) * 100) : 0;

    return jsonResponse({
      envelopes,
      summary: {
        total: envelopes.length,
        draft,
        sent,
        viewed,
        signed,
        voided,
        awaiting_signature: sent + viewed,
        total_signed_value_eur: totalSignedValueEur,
        total_pipeline_value_eur: totalPipelineValueEur,
        completion_rate_pct: completionRatePct,
      },
    });
  }

  // POST /sign/envelopes
  if (sub.length === 1 && sub[0] === 'envelopes' && method === 'POST') {
    let body: Record<string, unknown>;
    try {
      const raw = await c.req.text();
      body = raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      return errorResponse(400, 'invalid_json', 'Request body must be valid JSON.');
    }

    const rawKind = typeof body.template_kind === 'string' ? body.template_kind : 'order_form';
    const templateKind: SignTemplateKind = VALID_TEMPLATE_KINDS.has(rawKind)
      ? (rawKind as SignTemplateKind)
      : 'order_form';

    const companyName =
      typeof body.company_name === 'string' && body.company_name.trim()
        ? body.company_name.trim().slice(0, 160)
        : null;
    const dealId =
      typeof body.deal_id === 'string' && body.deal_id.trim() ? body.deal_id.trim() : null;
    const dealValueEur =
      typeof body.deal_value_eur === 'number' && Number.isFinite(body.deal_value_eur)
        ? Math.max(0, Math.round(body.deal_value_eur))
        : null;

    const pdfCheck = validatePdfDataUrl(body.pdf_data_url);
    if (!pdfCheck.ok) {
      return errorResponse(400, 'validation_error', pdfCheck.error);
    }
    const pdfFilename =
      pdfCheck.value && typeof body.pdf_filename === 'string' && body.pdf_filename.trim()
        ? body.pdf_filename.trim().slice(0, 180)
        : pdfCheck.value
          ? 'agreement.pdf'
          : null;

    const template = buildRainAgreementTemplate(templateKind, {
      companyName,
      dealValueEur,
    });
    const title = sanitizeNoEmDashes(
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 200)
        : template.defaultTitle,
    );
    const documentMarkdown = sanitizeNoEmDashes(
      typeof body.document_markdown === 'string' && body.document_markdown.trim()
        ? body.document_markdown
        : template.markdown,
    );

    const signers = normalizeSignersInput(body.signers, []);
    let fields = normalizeFieldsInput(body.fields, signers, []);
    if (fields.length === 0 && signers.length > 0 && signers[0]) {
      fields = defaultStarterFieldsForSigner(signers[0].id);
    }

    const message = sanitizeNoEmDashes(
      typeof body.message === 'string' ? body.message.trim().slice(0, 1000) : '',
    );
    const expiresAt =
      typeof body.expires_at === 'string' && Number.isFinite(Date.parse(body.expires_at))
        ? new Date(Date.parse(body.expires_at)).toISOString()
        : nowIso(nowMs + 30 * 24 * 60 * 60_000);

    const documentSha256 = await computeDocumentSha256({
      title,
      template_kind: templateKind,
      document_markdown: documentMarkdown,
      pdf_data_url: pdfCheck.value,
      pdf_filename: pdfFilename,
    });

    const envelope: SignEnvelopeRecord = {
      id: newPrefixedId('env'),
      title,
      template_kind: templateKind,
      status: 'draft',
      document_markdown: documentMarkdown,
      pdf_data_url: pdfCheck.value,
      pdf_filename: pdfFilename,
      document_sha256: documentSha256,
      completion_sha256: null,
      deal_id: dealId,
      company_name: companyName,
      deal_value_eur: dealValueEur,
      signers,
      fields,
      message,
      expires_at: expiresAt,
      created_by: user.email,
      owner_user_id: user.id,
      created_at: nowStr,
      sent_at: null,
      completed_at: null,
      updated_at: nowStr,
    };

    await putRecord(d1, tenantId, 'sign_envelopes', envelope.id, envelope, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });

    const ev = await appendSignEvent(d1, tenantId, {
      envelope_id: envelope.id,
      event_type: 'envelope.created',
      actor_name: actorName,
      actor_email: user.email,
      signer_id: null,
      ip_prefix: c.var.ipPrefix,
      user_agent: (c.req.header('user-agent') ?? 'Elephant Sign').slice(0, 200),
      detail: `Created ${templateKind.replace('_', ' ')} agreement "${envelope.title}".`,
      document_sha256: documentSha256,
      created_at: nowStr,
    });

    await appendAudit(d1, {
      tenantId,
      action: 'sign.envelope_created',
      actorId: user.email,
      entityType: 'sign_envelope',
      entityId: envelope.id,
      payload: {
        title: envelope.title,
        template_kind: envelope.template_kind,
        document_sha256: documentSha256,
      },
      createdAt: nowStr,
    });

    return jsonResponse({ envelope, events: [ev] }, 201);
  }

  // Routes targeting /sign/envelopes/:id
  if (sub.length >= 2 && sub[0] === 'envelopes') {
    const id = sub[1]!;
    const existing = await getRecord<SignEnvelopeRecord>(d1, tenantId, 'sign_envelopes', id);
    if (!existing) {
      return errorResponse(404, 'not_found', 'Agreement envelope not found.');
    }

    // GET /sign/envelopes/:id
    if (sub.length === 2 && method === 'GET') {
      if (existing.status === 'draft' && isForbiddenByOwnership(user, existing.owner_user_id)) {
        return ownerForbiddenResponse('draft agreement envelope');
      }
      const events = await listEnvelopeEvents(d1, tenantId, id);
      return jsonResponse({ envelope: existing, events });
    }

    // PATCH /sign/envelopes/:id
    if (sub.length === 2 && method === 'PATCH') {
      if (isForbiddenByOwnership(user, existing.owner_user_id)) {
        return ownerForbiddenResponse('agreement envelope');
      }
      if (existing.status === 'signed' || existing.status === 'voided') {
        return errorResponse(
          409,
          'envelope_locked',
          `Cannot edit an envelope that is already ${existing.status}.`,
        );
      }

      let body: Record<string, unknown>;
      try {
        const raw = await c.req.text();
        body = raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {};
      } catch {
        return errorResponse(400, 'invalid_json', 'Request body must be valid JSON.');
      }

      const isSentOrViewed = existing.status === 'sent' || existing.status === 'viewed';
      if (
        isSentOrViewed &&
        ((typeof body.document_markdown === 'string' &&
          body.document_markdown !== existing.document_markdown) ||
          (body.pdf_data_url !== undefined && body.pdf_data_url !== existing.pdf_data_url))
      ) {
        return errorResponse(
          409,
          'document_hash_locked',
          'Document content is cryptographically locked after sending. Void this envelope to create a revised draft.',
        );
      }

      let nextPdfDataUrl = existing.pdf_data_url;
      let nextPdfFilename = existing.pdf_filename;
      if (body.pdf_data_url !== undefined) {
        const pdfCheck = validatePdfDataUrl(body.pdf_data_url);
        if (!pdfCheck.ok) {
          return errorResponse(400, 'validation_error', pdfCheck.error);
        }
        nextPdfDataUrl = pdfCheck.value;
        nextPdfFilename =
          nextPdfDataUrl === null
            ? null
            : typeof body.pdf_filename === 'string' && body.pdf_filename.trim()
              ? body.pdf_filename.trim().slice(0, 180)
              : existing.pdf_filename || 'agreement.pdf';
      } else if (typeof body.pdf_filename === 'string') {
        nextPdfFilename = body.pdf_filename.trim().slice(0, 180) || null;
      }

      const nextTitle =
        typeof body.title === 'string' && body.title.trim()
          ? sanitizeNoEmDashes(body.title.trim().slice(0, 200))
          : existing.title;
      const nextTemplateKind: SignTemplateKind =
        typeof body.template_kind === 'string' && VALID_TEMPLATE_KINDS.has(body.template_kind)
          ? (body.template_kind as SignTemplateKind)
          : existing.template_kind;
      const nextMarkdown =
        typeof body.document_markdown === 'string'
          ? sanitizeNoEmDashes(body.document_markdown)
          : existing.document_markdown;

      const nextSigners =
        body.signers !== undefined && !isSentOrViewed
          ? normalizeSignersInput(body.signers, existing.signers)
          : existing.signers;
      const nextFields =
        body.fields !== undefined && !isSentOrViewed
          ? normalizeFieldsInput(body.fields, nextSigners, existing.fields)
          : existing.fields;

      const nextCompanyName =
        body.company_name !== undefined
          ? typeof body.company_name === 'string' && body.company_name.trim()
            ? body.company_name.trim().slice(0, 160)
            : null
          : existing.company_name;
      const nextDealId =
        body.deal_id !== undefined
          ? typeof body.deal_id === 'string' && body.deal_id.trim()
            ? body.deal_id.trim()
            : null
          : existing.deal_id;
      const nextDealValueEur =
        body.deal_value_eur !== undefined
          ? typeof body.deal_value_eur === 'number' && Number.isFinite(body.deal_value_eur)
            ? Math.max(0, Math.round(body.deal_value_eur))
            : null
          : existing.deal_value_eur;
      const nextMessage =
        typeof body.message === 'string'
          ? sanitizeNoEmDashes(body.message.trim().slice(0, 1000))
          : existing.message;
      const nextExpiresAt =
        body.expires_at !== undefined
          ? typeof body.expires_at === 'string' && Number.isFinite(Date.parse(body.expires_at))
            ? new Date(Date.parse(body.expires_at)).toISOString()
            : null
          : existing.expires_at;

      const nextDocSha256 = isSentOrViewed
        ? existing.document_sha256
        : await computeDocumentSha256({
            title: nextTitle,
            template_kind: nextTemplateKind,
            document_markdown: nextMarkdown,
            pdf_data_url: nextPdfDataUrl,
            pdf_filename: nextPdfFilename,
          });

      const updated: SignEnvelopeRecord = {
        ...existing,
        title: nextTitle,
        template_kind: nextTemplateKind,
        document_markdown: nextMarkdown,
        pdf_data_url: nextPdfDataUrl,
        pdf_filename: nextPdfFilename,
        document_sha256: nextDocSha256,
        deal_id: nextDealId,
        company_name: nextCompanyName,
        deal_value_eur: nextDealValueEur,
        signers: nextSigners,
        fields: nextFields,
        message: nextMessage,
        expires_at: nextExpiresAt,
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'sign_envelopes', id, updated, {
        createdAt: existing.created_at,
        updatedAt: nowStr,
      });

      await appendSignEvent(d1, tenantId, {
        envelope_id: id,
        event_type: 'envelope.updated',
        actor_name: actorName,
        actor_email: user.email,
        signer_id: null,
        ip_prefix: c.var.ipPrefix,
        user_agent: (c.req.header('user-agent') ?? 'Elephant Sign').slice(0, 200),
        detail: `Updated agreement details (${nextSigners.length} signer(s), ${nextFields.length} field(s)).`,
        document_sha256: nextDocSha256,
        created_at: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'sign.envelope_updated',
        actorId: user.email,
        entityType: 'sign_envelope',
        entityId: id,
        payload: { title: updated.title, document_sha256: nextDocSha256 },
        createdAt: nowStr,
      });

      const events = await listEnvelopeEvents(d1, tenantId, id);
      return jsonResponse({ envelope: updated, events });
    }

    // DELETE /sign/envelopes/:id
    if (sub.length === 2 && method === 'DELETE') {
      if (isForbiddenByOwnership(user, existing.owner_user_id)) {
        return ownerForbiddenResponse('agreement envelope');
      }
      if (existing.status !== 'draft' && existing.status !== 'voided') {
        return errorResponse(
          409,
          'cannot_delete_active_envelope',
          'Only draft or voided envelopes can be deleted. Void active envelopes first.',
        );
      }
      await deleteRecord(d1, tenantId, 'sign_envelopes', id);
      const events = await listEnvelopeEvents(d1, tenantId, id);
      for (const ev of events) {
        await deleteRecord(d1, tenantId, 'sign_events', ev.id);
      }
      await appendAudit(d1, {
        tenantId,
        action: 'sign.envelope_deleted',
        actorId: user.email,
        entityType: 'sign_envelope',
        entityId: id,
        payload: { title: existing.title },
        createdAt: nowStr,
      });
      return jsonResponse({ ok: true, deleted_id: id });
    }

    // POST /sign/envelopes/:id/send
    if (sub.length === 3 && sub[2] === 'send' && method === 'POST') {
      if (isForbiddenByOwnership(user, existing.owner_user_id)) {
        return ownerForbiddenResponse('agreement envelope');
      }
      if (existing.status === 'signed' || existing.status === 'voided') {
        return errorResponse(
          409,
          'envelope_locked',
          `Cannot send an envelope with status "${existing.status}".`,
        );
      }
      if (existing.signers.length === 0) {
        return errorResponse(
          400,
          'missing_signers',
          'Add at least one recipient signer before sending.',
        );
      }
      for (const signer of existing.signers) {
        if (!signer.name.trim() || !isValidEmail(signer.email)) {
          return errorResponse(
            400,
            'invalid_signer',
            `Signer "${signer.name || 'Unnamed'}" must have a valid name and email address.`,
          );
        }
      }
      const hasSignatureField = existing.fields.some((f) => f.kind === 'signature');
      if (!hasSignatureField) {
        return errorResponse(
          400,
          'missing_signature_field',
          'Place at least one Signature field on the document before sending.',
        );
      }

      const lockedDocSha = await computeDocumentSha256(existing);
      const signersWithTokens: SignRecipient[] = existing.signers.map((signer) => ({
        ...signer,
        token: signer.token && signer.token.length >= 12 ? signer.token : randomChars(TOKEN_ALPHABET, 32),
      }));

      const updated: SignEnvelopeRecord = {
        ...existing,
        status: existing.status === 'viewed' ? 'viewed' : 'sent',
        document_sha256: lockedDocSha,
        signers: signersWithTokens,
        sent_at: existing.sent_at ?? nowStr,
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'sign_envelopes', id, updated, {
        createdAt: existing.created_at,
        updatedAt: nowStr,
      });

      await appendSignEvent(d1, tenantId, {
        envelope_id: id,
        event_type: 'envelope.sent',
        actor_name: actorName,
        actor_email: user.email,
        signer_id: null,
        ip_prefix: c.var.ipPrefix,
        user_agent: (c.req.header('user-agent') ?? 'Elephant Sign').slice(0, 200),
        detail: `Locked document SHA-256 and generated live signing links for ${signersWithTokens.map((s) => s.name).join(', ')}.`,
        document_sha256: lockedDocSha,
        created_at: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'sign.envelope_sent',
        actorId: user.email,
        entityType: 'sign_envelope',
        entityId: id,
        payload: {
          title: updated.title,
          document_sha256: lockedDocSha,
          signer_count: signersWithTokens.length,
        },
        createdAt: nowStr,
      });

      const events = await listEnvelopeEvents(d1, tenantId, id);
      return jsonResponse({
        envelope: updated,
        events,
        signing_urls: signersWithTokens.map((s) => ({
          signer_id: s.id,
          name: s.name,
          email: s.email,
          token: s.token,
          path: `/esign/${s.token}`,
          url: `${reqOrigin}/esign/${s.token}`,
        })),
      });
    }

    // POST /sign/envelopes/:id/void
    if (sub.length === 3 && sub[2] === 'void' && method === 'POST') {
      if (isForbiddenByOwnership(user, existing.owner_user_id)) {
        return ownerForbiddenResponse('agreement envelope');
      }
      if (existing.status === 'signed') {
        return errorResponse(409, 'already_signed', 'Signed agreements cannot be voided.');
      }
      if (existing.status === 'voided') {
        return errorResponse(409, 'already_voided', 'This envelope is already voided.');
      }

      let reason = 'Voided by sender.';
      try {
        const raw = await c.req.text();
        if (raw.trim()) {
          const parsed = JSON.parse(raw) as { reason?: unknown };
          if (typeof parsed.reason === 'string' && parsed.reason.trim()) {
            reason = sanitizeNoEmDashes(parsed.reason.trim().slice(0, 300));
          }
        }
      } catch {
        // Ignore empty or malformed optional reason body
      }

      const voidedSigners: SignRecipient[] = existing.signers.map((s) => ({
        ...s,
        token: null,
      }));
      const updated: SignEnvelopeRecord = {
        ...existing,
        status: 'voided',
        signers: voidedSigners,
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'sign_envelopes', id, updated, {
        createdAt: existing.created_at,
        updatedAt: nowStr,
      });

      await appendSignEvent(d1, tenantId, {
        envelope_id: id,
        event_type: 'envelope.voided',
        actor_name: actorName,
        actor_email: user.email,
        signer_id: null,
        ip_prefix: c.var.ipPrefix,
        user_agent: (c.req.header('user-agent') ?? 'Elephant Sign').slice(0, 200),
        detail: `Envelope voided and all signing tokens revoked. Reason: ${reason}`,
        document_sha256: existing.document_sha256,
        created_at: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'sign.envelope_voided',
        actorId: user.email,
        entityType: 'sign_envelope',
        entityId: id,
        payload: { reason },
        createdAt: nowStr,
      });

      const events = await listEnvelopeEvents(d1, tenantId, id);
      return jsonResponse({ envelope: updated, events });
    }

    // POST /sign/envelopes/:id/draft-ai
    if (sub.length === 3 && sub[2] === 'draft-ai' && method === 'POST') {
      if (isForbiddenByOwnership(user, existing.owner_user_id)) {
        return ownerForbiddenResponse('agreement envelope');
      }
      if (existing.status !== 'draft') {
        return errorResponse(
          409,
          'envelope_locked',
          'AI legal clause drafting is only permitted while the envelope is in draft status.',
        );
      }

      let body: Record<string, unknown> = {};
      try {
        const raw = await c.req.text();
        if (raw.trim()) body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return errorResponse(400, 'invalid_json', 'Request body must be valid JSON.');
      }

      const gov = await enforceAiGovernance({
        d1,
        tenantId,
        user,
        feature: 'ai_generation',
        estimatedMicrocents: 3500,
        nowMs,
        action: 'sign.draft_ai',
      });

      const instructions = typeof body.instructions === 'string' ? body.instructions.trim() : '';
      const companyName =
        typeof body.company_name === 'string' && body.company_name.trim()
          ? body.company_name.trim()
          : existing.company_name || 'Counterparty Organization';
      const scope = typeof body.scope === 'string' ? body.scope.trim() : '';
      const commercialTerms = typeof body.commercial_terms === 'string' ? body.commercial_terms.trim() : '';
      const jurisdiction = typeof body.jurisdiction === 'string' ? body.jurisdiction.trim() : 'Paris, France';
      const templateKind: SignTemplateKind =
        typeof body.template_kind === 'string' && VALID_TEMPLATE_KINDS.has(body.template_kind)
          ? (body.template_kind as SignTemplateKind)
          : existing.template_kind;

      const drafted = await generateLegalDraftMarkdown({
        envelope: existing,
        instructions,
        companyName,
        scope,
        commercialTerms,
        jurisdiction,
        templateKind,
        ai,
        circuitCtx: { d1, tenantId, nowMs },
      });

      await recordAiSpend({
        d1,
        tenantId,
        user,
        microcents: 3500,
        action: 'sign.draft_ai',
        nowMs,
      });

      const nextDocSha = await computeDocumentSha256({
        title: existing.title,
        template_kind: templateKind,
        document_markdown: drafted.markdown,
        pdf_data_url: existing.pdf_data_url,
        pdf_filename: existing.pdf_filename,
      });

      const updated: SignEnvelopeRecord = {
        ...existing,
        template_kind: templateKind,
        company_name: companyName,
        document_markdown: drafted.markdown,
        document_sha256: nextDocSha,
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'sign_envelopes', id, updated, {
        createdAt: existing.created_at,
        updatedAt: nowStr,
      });

      await appendSignEvent(d1, tenantId, {
        envelope_id: id,
        event_type: 'envelope.ai_drafted',
        actor_name: actorName,
        actor_email: user.email,
        signer_id: null,
        ip_prefix: c.var.ipPrefix,
        user_agent: (c.req.header('user-agent') ?? 'Elephant Sign').slice(0, 200),
        detail: `Refined agreement clauses via ${drafted.modelUsed}.`,
        document_sha256: nextDocSha,
        created_at: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'sign.envelope_ai_drafted',
        actorId: user.email,
        entityType: 'sign_envelope',
        entityId: id,
        payload: { model_used: drafted.modelUsed, document_sha256: nextDocSha },
        createdAt: nowStr,
      });

      const events = await listEnvelopeEvents(d1, tenantId, id);
      return attachQuotaWarningHeader(
        jsonResponse({
          envelope: updated,
          events,
          document_markdown: drafted.markdown,
          model_used: drafted.modelUsed,
        }),
        gov.warningHeader,
      );
    }

    // GET /sign/envelopes/:id/certificate
    if (sub.length === 3 && sub[2] === 'certificate' && method === 'GET') {
      if (existing.status === 'draft' && isForbiddenByOwnership(user, existing.owner_user_id)) {
        return ownerForbiddenResponse('draft agreement envelope');
      }
      const events = await listEnvelopeEvents(d1, tenantId, id);
      const certificate = await buildCertificate(existing, events);
      return jsonResponse({ certificate });
    }

    // GET /sign/envelopes/:id/sealed-pdf
    if (sub.length === 3 && sub[2] === 'sealed-pdf' && method === 'GET') {
      if (existing.status === 'draft' && isForbiddenByOwnership(user, existing.owner_user_id)) {
        return ownerForbiddenResponse('draft agreement envelope');
      }
      const events = await listEnvelopeEvents(d1, tenantId, id);
      const { bytes, filename } = buildEnvelopeSealedPdf(existing, events);
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Cache-Control': 'no-store',
        },
      });
    }
  }

  return null;
}

/**
 * Public recipient lookup by signing token.
 * Fails closed (`null`) if token is missing, envelope is draft/voided, or unsigned link is expired.
 * Never exposes internal CRM IDs or other signers' tokens/emails.
 */
export async function getPublicEnvelopeByToken(
  d1: D1Database,
  tenantId: string,
  token: string,
  nowMs: number,
): Promise<PublicSignEnvelopePayload | null> {
  const trimmed = token.trim();
  if (!trimmed) return null;

  await ensureDocuSignReady(d1, tenantId, nowMs);
  const envelopes = await listRecords<SignEnvelopeRecord>(d1, tenantId, 'sign_envelopes');

  let matchedEnvelope: SignEnvelopeRecord | null = null;
  let matchedSignerIndex = -1;

  for (const env of envelopes) {
    const idx = env.signers.findIndex((s) => s.token !== null && s.token === trimmed);
    if (idx !== -1) {
      matchedEnvelope = env;
      matchedSignerIndex = idx;
      break;
    }
  }

  if (!matchedEnvelope || matchedSignerIndex === -1) return null;
  if (matchedEnvelope.status === 'draft' || matchedEnvelope.status === 'voided') return null;

  const signer = matchedEnvelope.signers[matchedSignerIndex]!;
  if (
    matchedEnvelope.status !== 'signed' &&
    matchedEnvelope.expires_at &&
    Date.parse(matchedEnvelope.expires_at) < nowMs
  ) {
    return null;
  }

  const nowStr = nowIso(nowMs);
  let activeEnvelope = matchedEnvelope;
  let activeSigner = signer;

  if (signer.status === 'pending') {
    activeSigner = { ...signer, status: 'viewed' };
    const nextSigners = matchedEnvelope.signers.map((s, idx) =>
      idx === matchedSignerIndex ? activeSigner : s,
    );
    activeEnvelope = {
      ...matchedEnvelope,
      status: matchedEnvelope.status === 'sent' ? 'viewed' : matchedEnvelope.status,
      signers: nextSigners,
      updated_at: nowStr,
    };
    await putRecord(d1, tenantId, 'sign_envelopes', activeEnvelope.id, activeEnvelope, {
      createdAt: activeEnvelope.created_at,
      updatedAt: nowStr,
    });
    await appendSignEvent(d1, tenantId, {
      envelope_id: activeEnvelope.id,
      event_type: 'recipient.viewed',
      actor_name: activeSigner.name,
      actor_email: activeSigner.email,
      signer_id: activeSigner.id,
      ip_prefix: null,
      user_agent: 'Public Signing Room',
      detail: `${activeSigner.name} opened the agreement for review.`,
      document_sha256: activeEnvelope.document_sha256,
      created_at: nowStr,
    });
  }

  const events = await listEnvelopeEvents(d1, tenantId, activeEnvelope.id);
  const certificate =
    activeEnvelope.status === 'signed'
      ? await buildCertificate(activeEnvelope, events, { maskOtherSignerId: activeSigner.id })
      : null;

  return {
    envelope_id: activeEnvelope.id,
    title: activeEnvelope.title,
    template_kind: activeEnvelope.template_kind,
    status: activeEnvelope.status,
    company_name: activeEnvelope.company_name,
    document_markdown: activeEnvelope.document_markdown,
    pdf_data_url: activeEnvelope.pdf_data_url,
    pdf_filename: activeEnvelope.pdf_filename,
    document_sha256: activeEnvelope.document_sha256,
    completion_sha256: activeEnvelope.completion_sha256,
    message: activeEnvelope.message,
    sent_at: activeEnvelope.sent_at,
    completed_at: activeEnvelope.completed_at,
    expires_at: activeEnvelope.expires_at,
    signer: {
      id: activeSigner.id,
      name: activeSigner.name,
      email: activeSigner.email,
      role: activeSigner.role,
      order: activeSigner.order,
      status: activeSigner.status,
      signed_at: activeSigner.signed_at,
      signature_data_url: activeSigner.signature_data_url,
      signature_type: activeSigner.signature_type,
      typed_name: activeSigner.typed_name,
      consent_accepted: activeSigner.consent_accepted,
    },
    fields_for_signer: activeEnvelope.fields.filter((f) => f.signer_id === activeSigner.id),
    other_signers: activeEnvelope.signers
      .filter((s) => s.id !== activeSigner.id)
      .map((s) => ({
        name: s.name,
        role: s.role,
        order: s.order,
        status: s.status,
        signed_at: s.signed_at,
      })),
    certificate,
  };
}

/**
 * Generates the binary sealed PDF for an external recipient signing room token.
 * Fails closed (`null`) if token is invalid, envelope is draft/voided, or unsigned link is expired.
 * Masks other signatories' emails and IP prefixes.
 */
export async function getPublicSealedPdfByToken(
  d1: D1Database,
  tenantId: string,
  token: string,
  nowMs: number,
): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const trimmed = token.trim();
  if (!trimmed) return null;

  await ensureDocuSignReady(d1, tenantId, nowMs);
  const envelopes = await listRecords<SignEnvelopeRecord>(d1, tenantId, 'sign_envelopes');

  let matchedEnvelope: SignEnvelopeRecord | null = null;
  let matchedSigner: SignRecipient | null = null;

  for (const env of envelopes) {
    const signer = env.signers.find((s) => s.token !== null && s.token === trimmed);
    if (signer) {
      matchedEnvelope = env;
      matchedSigner = signer;
      break;
    }
  }

  if (!matchedEnvelope || !matchedSigner) return null;
  if (matchedEnvelope.status === 'draft' || matchedEnvelope.status === 'voided') return null;

  if (
    matchedEnvelope.status !== 'signed' &&
    matchedEnvelope.expires_at &&
    Date.parse(matchedEnvelope.expires_at) < nowMs
  ) {
    return null;
  }

  const events = await listEnvelopeEvents(d1, tenantId, matchedEnvelope.id);
  return buildEnvelopeSealedPdf(matchedEnvelope, events, {
    maskOtherSignerId: matchedSigner.id,
  });
}

/**
 * Completes a recipient's cryptographic signature on a public signing room link.
 * Computes the tamper-evident SHA-256 completion seal when all signers finish,
 * auto-advances any linked CRM deal to `won`, and announces completion in `#wins` if present.
 */
export async function completePublicEnvelopeSignature(
  d1: D1Database,
  tenantId: string,
  token: string,
  payload: CompletePublicSignaturePayload,
  meta: { ipPrefix: string; userAgent: string },
  nowMs: number,
): Promise<CompletePublicSignatureResult> {
  if (payload.consent_accepted !== true) {
    throw new SignPublicError(
      400,
      'consent_required',
      'You must accept the electronic signature consent disclosure before completing.',
    );
  }

  if (!VALID_SIGNATURE_TYPES.has(payload.signature_type)) {
    throw new SignPublicError(400, 'invalid_signature_type', 'Signature type must be drawn, typed, or uploaded.');
  }

  const sigCheck = validateSignatureDataUrl(payload.signature_data_url);
  if (!sigCheck.ok) {
    throw new SignPublicError(400, 'invalid_signature', sigCheck.error);
  }

  await ensureDocuSignReady(d1, tenantId, nowMs);
  const envelopes = await listRecords<SignEnvelopeRecord>(d1, tenantId, 'sign_envelopes');

  let matchedEnvelope: SignEnvelopeRecord | null = null;
  let matchedSignerIndex = -1;
  for (const env of envelopes) {
    const idx = env.signers.findIndex((s) => s.token !== null && s.token === token.trim());
    if (idx !== -1) {
      matchedEnvelope = env;
      matchedSignerIndex = idx;
      break;
    }
  }

  if (!matchedEnvelope || matchedSignerIndex === -1) {
    throw new SignPublicError(404, 'not_found', 'Signing link is invalid, voided, or expired.');
  }
  if (matchedEnvelope.status === 'draft' || matchedEnvelope.status === 'voided') {
    throw new SignPublicError(404, 'not_found', 'Signing link is no longer active.');
  }
  if (
    matchedEnvelope.status !== 'signed' &&
    matchedEnvelope.expires_at &&
    Date.parse(matchedEnvelope.expires_at) < nowMs
  ) {
    throw new SignPublicError(410, 'envelope_expired', 'This signing invitation has expired.');
  }

  const signer = matchedEnvelope.signers[matchedSignerIndex]!;
  if (signer.status === 'signed') {
    throw new SignPublicError(409, 'already_signed', 'You have already signed this agreement.');
  }

  const waitingOnEarlier = matchedEnvelope.signers.some(
    (s) => s.order < signer.order && s.status !== 'signed',
  );
  if (waitingOnEarlier) {
    throw new SignPublicError(
      409,
      'signing_order_pending',
      'An earlier signatory in the routing order must sign before you can complete.',
    );
  }

  const nowStr = nowIso(nowMs);
  const todayIso = nowStr.slice(0, 10);
  const fieldValues = payload.field_values ?? {};

  const updatedFields: SignFieldPlacement[] = matchedEnvelope.fields.map((field) => {
    if (field.signer_id !== signer.id) return field;
    const submitted = fieldValues[field.id];

    if (field.kind === 'signature') {
      const nextVal =
        typeof submitted === 'string' && submitted.trim() ? submitted.trim() : sigCheck.value;
      return { ...field, value: nextVal };
    }
    if (field.kind === 'date') {
      const nextVal =
        typeof submitted === 'string' && submitted.trim()
          ? submitted.trim().slice(0, 64)
          : typeof field.value === 'string' && field.value.trim()
            ? field.value
            : todayIso;
      return { ...field, value: nextVal };
    }
    if (field.kind === 'checkbox') {
      const nextVal = typeof submitted === 'boolean' ? submitted : Boolean(field.value);
      return { ...field, value: nextVal };
    }
    if (typeof submitted === 'string') {
      return { ...field, value: submitted.trim().slice(0, 500) };
    }
    return field;
  });

  // Verify every required field assigned to this signer is filled
  for (const field of updatedFields) {
    if (field.signer_id !== signer.id || !field.required) continue;
    if (field.kind === 'checkbox') {
      if (field.value !== true) {
        throw new SignPublicError(
          400,
          'missing_required_field',
          `Please check required field "${field.label}" before signing.`,
        );
      }
    } else if (typeof field.value !== 'string' || field.value.trim().length === 0) {
      throw new SignPublicError(
        400,
        'missing_required_field',
        `Please complete required field "${field.label}" before signing.`,
      );
    }
  }

  const safeUserAgent = (meta.userAgent || 'unknown').slice(0, 240);
  const safeIpPrefix = meta.ipPrefix || 'unknown';
  const typedName =
    typeof payload.typed_name === 'string' && payload.typed_name.trim()
      ? payload.typed_name.trim().slice(0, 160)
      : signer.name;

  const updatedSigner: SignRecipient = {
    ...signer,
    status: 'signed',
    signed_at: nowStr,
    ip_prefix: safeIpPrefix,
    user_agent: safeUserAgent,
    consent_accepted: true,
    signature_data_url: sigCheck.value,
    signature_type: payload.signature_type,
    typed_name: typedName,
  };

  const nextSigners = matchedEnvelope.signers.map((s, idx) =>
    idx === matchedSignerIndex ? updatedSigner : s,
  );
  const allSigned = nextSigners.every((s) => s.status === 'signed');

  await appendSignEvent(d1, tenantId, {
    envelope_id: matchedEnvelope.id,
    event_type: 'recipient.signed',
    actor_name: updatedSigner.name,
    actor_email: updatedSigner.email,
    signer_id: updatedSigner.id,
    ip_prefix: safeIpPrefix,
    user_agent: safeUserAgent,
    detail: `${updatedSigner.name} (${updatedSigner.role}) accepted eIDAS/ESIGN electronic consent and signed (${payload.signature_type}).`,
    document_sha256: matchedEnvelope.document_sha256,
    created_at: nowStr,
  });

  await appendAudit(d1, {
    tenantId,
    action: 'sign.recipient_signed',
    actorId: updatedSigner.email,
    principalKind: 'public',
    entityType: 'sign_envelope',
    entityId: matchedEnvelope.id,
    payload: {
      signer_id: updatedSigner.id,
      signature_type: payload.signature_type,
      ip_prefix: safeIpPrefix,
      document_sha256: matchedEnvelope.document_sha256,
    },
    createdAt: nowStr,
  });

  let updatedEnvelope: SignEnvelopeRecord = {
    ...matchedEnvelope,
    status: allSigned ? 'signed' : 'viewed',
    signers: nextSigners,
    fields: updatedFields,
    completed_at: allSigned ? nowStr : matchedEnvelope.completed_at,
    updated_at: nowStr,
  };

  if (allSigned) {
    const completedEventTime = nowIso(nowMs + 1);
    await appendSignEvent(d1, tenantId, {
      envelope_id: updatedEnvelope.id,
      event_type: 'envelope.completed',
      actor_name: 'Elephant Sign (Rain E-Signature)',
      actor_email: null,
      signer_id: null,
      ip_prefix: null,
      user_agent: 'Elephant Sign Seal Engine',
      detail: 'All signatories executed. Tamper-evident SHA-256 completion certificate sealed.',
      document_sha256: updatedEnvelope.document_sha256,
      created_at: completedEventTime,
    });

    const allEvents = await listEnvelopeEvents(d1, tenantId, updatedEnvelope.id);
    const completionSha256 = await computeCompletionSha256(updatedEnvelope, allEvents);
    updatedEnvelope = {
      ...updatedEnvelope,
      completion_sha256: completionSha256,
    };

    await appendAudit(d1, {
      tenantId,
      action: 'sign.envelope_completed',
      actorId: updatedSigner.email,
      principalKind: 'public',
      entityType: 'sign_envelope',
      entityId: updatedEnvelope.id,
      payload: {
        title: updatedEnvelope.title,
        document_sha256: updatedEnvelope.document_sha256,
        completion_sha256: completionSha256,
        deal_id: updatedEnvelope.deal_id,
      },
      createdAt: completedEventTime,
    });

    // Auto-advance linked CRM Deal to 'won' & append contract_signed activity
    if (updatedEnvelope.deal_id) {
      const linkedDeal = await getRecord<DealRecord>(
        d1,
        tenantId,
        'deals',
        updatedEnvelope.deal_id,
      );
      if (linkedDeal) {
        const wonDeal: DealRecord = {
          ...linkedDeal,
          stage: 'won',
          revision: linkedDeal.revision + 1,
          updated_at: nowStr,
        };
        await putRecord(d1, tenantId, 'deals', linkedDeal.id, wonDeal, {
          createdAt: linkedDeal.created_at,
          updatedAt: nowStr,
        });

        const actId = newPrefixedId('act');
        const activity: ActivityRecord = {
          id: actId,
          tenant_id: tenantId,
          company_id: linkedDeal.company_id ?? null,
          contact_id: linkedDeal.primary_contact_id ?? null,
          deal_id: linkedDeal.id,
          actor_id: updatedSigner.email,
          kind: 'contract_signed',
          channel: 'esign',
          summary: `Agreement signed & sealed via Elephant Sign: "${updatedEnvelope.title}" by ${updatedSigner.name}. Deal automatically moved to Won.`,
          metadata_json: {
            envelope_id: updatedEnvelope.id,
            document_sha256: updatedEnvelope.document_sha256,
            completion_sha256: completionSha256,
            deal_value_eur: updatedEnvelope.deal_value_eur,
          },
          occurred_at: nowStr,
        };
        await putRecord(d1, tenantId, 'activities', actId, activity, {
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });
      }
    }

    // Celebrate in #wins channel (chan_wins) if present
    const winsChannel = await getRecord<Record<string, unknown>>(
      d1,
      tenantId,
      'channels',
      'chan_wins',
    );
    if (winsChannel) {
      const msgId = newPrefixedId('cmsg');
      const valueTag =
        typeof updatedEnvelope.deal_value_eur === 'number' && updatedEnvelope.deal_value_eur > 0
          ? ` (${formatEurPlain(updatedEnvelope.deal_value_eur)})`
          : '';
      const celebrationText =
        `Agreement signed & sealed: @${updatedEnvelope.title}${valueTag} executed by ${updatedSigner.name}. ` +
        `SHA-256 seal ${completionSha256.slice(0, 12)} verified in Elephant Sign (Rain E-Signature).`;
      await putRecord(
        d1,
        tenantId,
        'channel_messages',
        msgId,
        {
          id: msgId,
          tenant_id: tenantId,
          channel_id: 'chan_wins',
          parent_id: null,
          author_id: 'elephant_esign_bot',
          author_name: 'Elephant Sign',
          author_email: 'esign@rain.elephant',
          author_role: 'system',
          body: celebrationText,
          mentions: [
            {
              kind: 'envelope',
              id: updatedEnvelope.id,
              label: updatedEnvelope.title,
              subtitle: updatedEnvelope.company_name ?? 'Elephant Sign',
              href: `/sign?envelope=${updatedEnvelope.id}`,
            },
          ],
          reactions: [{ emoji: '🎉', users: ['Elephant Sign'] }],
          attachments: [
            {
              kind: 'envelope',
              label: updatedEnvelope.title,
              href: `/sign?envelope=${updatedEnvelope.id}`,
            },
          ],
          converted_task_id: null,
          created_at: completedEventTime,
          updated_at: completedEventTime,
        },
        {
          isSample: false,
          createdAt: completedEventTime,
          updatedAt: completedEventTime,
        },
      );
    }
  }

  await putRecord(d1, tenantId, 'sign_envelopes', updatedEnvelope.id, updatedEnvelope, {
    createdAt: updatedEnvelope.created_at,
    updatedAt: nowStr,
  });

  const finalEvents = await listEnvelopeEvents(d1, tenantId, updatedEnvelope.id);
  const certificate = await buildCertificate(updatedEnvelope, finalEvents, {
    maskOtherSignerId: updatedSigner.id,
  });

  return {
    ok: true,
    envelope_status: updatedEnvelope.status,
    document_sha256: updatedEnvelope.document_sha256,
    completion_sha256: updatedEnvelope.completion_sha256,
    signed_at: nowStr,
    certificate,
  };
}
