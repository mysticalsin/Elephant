/**
 * Wave 7 Platform Moat, Ecosystem & Scale Architecture (#46-#50):
 * - #46 Multi-Tenant SaaS + Custom White-Label Domains + Policy Decision Point (ported from mysticalsin/secondary/packages/policy)
 * - #47 Bidirectional Agent-Native MCP Server tool specs (inspired by secondary/workers/mcp & polo/apps/mcp-server) + HMAC-SHA256 Signed Webhook Bus
 * - #48 Async Malware/YARA Scanning & Cryptographic File Provenance
 * - #49 Usage-Based Billing Quotas & Automated Lifecycle Policies
 * - #50 Collaborative Block Studio & Built-In Template Marketplace
 */
import { hmacSha256Hex, sha256HexBytes } from '../crypto.js';

export interface TenantPolicyRule {
  effect: 'allow' | 'deny';
  action: string;
  resource: string;
  roles: string[];
}

export interface PolicyDecision {
  allowed: boolean;
  reason: string;
}

/**
 * Multi-tenant Policy Decision Point (#46), adapted from mysticalsin/secondary/packages/policy.
 * Explicit `deny` always overrides `allow`; default is fail-closed (`deny`).
 */
export function evaluateTenantPolicy(
  rules: readonly TenantPolicyRule[],
  principalRoles: readonly string[],
  action: string,
  resource: string,
): PolicyDecision {
  const roleSet = new Set(principalRoles.map((r) => r.toLowerCase()));
  const matches = rules.filter(
    (r) =>
      (r.action === '*' || r.action === action) &&
      (r.resource === '*' || r.resource === resource) &&
      (r.roles.includes('*') || r.roles.some((role) => roleSet.has(role.toLowerCase()))),
  );

  const denied = matches.find((m) => m.effect === 'deny');
  if (denied) {
    return { allowed: false, reason: `Explicit deny policy on ${denied.action}:${denied.resource}` };
  }
  const allowed = matches.find((m) => m.effect === 'allow');
  if (allowed) {
    return { allowed: true, reason: `Allowed by policy rule on ${allowed.action}:${allowed.resource}` };
  }
  return { allowed: false, reason: 'Default deny: no matching tenant policy grant' };
}

export function generateDomainDnsRecords(hostname: string, verificationToken: string) {
  const clean = hostname.trim().toLowerCase();
  return {
    cname: { type: 'CNAME', host: clean, target: 'edge.elephant-rooms.workers.dev' },
    verificationTxt: { type: 'TXT', host: `_elephant-verify.${clean}`, value: `elephant-verify=${verificationToken}` },
    spf: { type: 'TXT', host: clean, value: 'v=spf1 include:_spf.elephant.mail ~all' },
    dkim: { type: 'CNAME', host: `el1._domainkey.${clean}`, target: `el1.dkim.elephant.mail` },
  };
}

export const ELEPHANT_MCP_TOOLS = [
  {
    name: 'search_proof',
    description: 'Search published proof videos, company facts, and Living Proof Graph claims.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
  },
  {
    name: 'create_deal_room',
    description: 'Provision a new Unified Digital Deal Room with default Mutual Action Plan milestones.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        accountName: { type: 'string' },
        accountDomain: { type: 'string' },
      },
      required: ['title', 'accountName'],
    },
  },
  {
    name: 'get_deal_heat',
    description: 'Return real-time System One Deal Heat (0-100) and buying committee roster for an account domain.',
    inputSchema: {
      type: 'object',
      properties: { domain: { type: 'string' } },
      required: ['domain'],
    },
  },
  {
    name: 'generate_abm_page',
    description: 'Generate a personalized 1-to-1 ABM microsite spec for a target enterprise account.',
    inputSchema: {
      type: 'object',
      properties: {
        accountName: { type: 'string' },
        industry: { type: 'string' },
      },
      required: ['accountName'],
    },
  },
] as const;

export async function signWebhookPayload(
  secretHex: string,
  timestampSec: number,
  bodyJson: string,
): Promise<string> {
  const sig = await hmacSha256Hex(secretHex, `${timestampSec}.${bodyJson}`);
  return `t=${timestampSec},v1=${sig}`;
}

export interface FileScanResult {
  sha256: string;
  sizeBytes: number;
  verdict: 'clean' | 'suspicious' | 'quarantined';
  yaraMatches: string[];
  codeSignature: 'macho_binary' | 'pe_executable' | 'elf_binary' | 'signed_archive' | 'pdf_document' | 'plain_data';
}

const YARA_RULES: ReadonlyArray<{ id: string; severity: 'suspicious' | 'quarantined'; pattern: RegExp }> = [
  { id: 'EICAR_TEST_SIGNATURE', severity: 'quarantined', pattern: /X5O!P%@AP\[4\\PZX54\(P\^\)7CC\)7\}\$EICAR-STANDARD-ANTIVIRUS-TEST-FILE/ },
  { id: 'PDF_OPENACTION_JS', severity: 'suspicious', pattern: /\/OpenAction[\s\S]{0,120}\/JavaScript/i },
  { id: 'POWERSHELL_ENCODED_CMD', severity: 'quarantined', pattern: /powershell(?:\.exe)?\s+-(?:enc|encodedcommand)\s+[A-Za-z0-9+/=]{16,}/i },
  { id: 'OFFICE_VBA_AUTOEXEC', severity: 'suspicious', pattern: /\b(?:AutoOpen|Document_Open|Workbook_Open)\b/i },
];

/** Runs magic-byte provenance + YARA/EICAR signature inspection + SHA-256 hashing (#48). */
export async function scanFileProvenance(
  bytes: Uint8Array,
): Promise<FileScanResult> {
  const sha256 = await sha256HexBytes(bytes);
  let codeSignature: FileScanResult['codeSignature'] = 'plain_data';
  if (bytes.length >= 4) {
    const b0 = bytes[0]!;
    const b1 = bytes[1]!;
    const b2 = bytes[2]!;
    const b3 = bytes[3]!;
    if (b0 === 0x4d && b1 === 0x5a) codeSignature = 'pe_executable';
    else if (
      (b0 === 0xcf && b1 === 0xfa && b2 === 0xed && b3 === 0xfe) ||
      (b0 === 0xca && b1 === 0xfe && b2 === 0xba && b3 === 0xbe)
    ) {
      codeSignature = 'macho_binary';
    } else if (b0 === 0x7f && b1 === 0x45 && b2 === 0x4c && b3 === 0x46) codeSignature = 'elf_binary';
    else if (b0 === 0x25 && b1 === 0x50 && b2 === 0x44 && b3 === 0x46) codeSignature = 'pdf_document';
    else if (b0 === 0x50 && b1 === 0x4b) codeSignature = 'signed_archive';
  }

  const sample = new TextDecoder('utf-8').decode(bytes.slice(0, 65_536));
  const yaraMatches: string[] = [];
  let verdict: FileScanResult['verdict'] = 'clean';

  for (const rule of YARA_RULES) {
    if (rule.pattern.test(sample)) {
      yaraMatches.push(rule.id);
      if (rule.severity === 'quarantined') verdict = 'quarantined';
      else if (verdict === 'clean') verdict = 'suspicious';
    }
  }

  return {
    sha256,
    sizeBytes: bytes.length,
    verdict,
    yaraMatches,
    codeSignature,
  };
}

export interface QuotaReport {
  seatsUsedPct: number;
  storageUsedPct: number;
  roomsUsedPct: number;
  overQuota: boolean;
  warnings: string[];
}

export function evaluateQuotaUsage(input: {
  seatsUsed: number;
  seatLimit: number;
  storageBytesUsed: number;
  storageGbLimit: number;
  roomsUsed: number;
  roomsLimit: number;
}): QuotaReport {
  const seatsUsedPct = Math.round((input.seatsUsed / Math.max(1, input.seatLimit)) * 100);
  const storageGbUsed = input.storageBytesUsed / (1024 * 1024 * 1024);
  const storageUsedPct = Math.round((storageGbUsed / Math.max(1, input.storageGbLimit)) * 100);
  const roomsUsedPct = Math.round((input.roomsUsed / Math.max(1, input.roomsLimit)) * 100);
  const warnings: string[] = [];
  if (seatsUsedPct >= 90) warnings.push(`Seats at ${seatsUsedPct}% of plan limit`);
  if (storageUsedPct >= 85) warnings.push(`R2 storage at ${storageUsedPct}% of ${input.storageGbLimit} GB quota`);
  if (roomsUsedPct >= 90) warnings.push(`Deal Rooms at ${roomsUsedPct}% of plan limit`);
  return {
    seatsUsedPct,
    storageUsedPct,
    roomsUsedPct,
    overQuota: seatsUsedPct > 100 || storageUsedPct > 100 || roomsUsedPct > 100,
    warnings,
  };
}

export const BUILTIN_STUDIO_TEMPLATES = [
  {
    slug: 'enterprise-rfp-room',
    name: 'Enterprise RFP Deal Room',
    category: 'enterprise_rfp' as const,
    description: 'Executive intro video + MAP milestones + SOC2 Trust Pack + Interactive CFO ROI block.',
    blocks: [
      { id: 'hero', kind: 'hero', title: 'Executive Proposal & Proof Room' },
      { id: 'video', kind: 'video_playlist', title: 'Verified Customer Walkthroughs' },
      { id: 'map', kind: 'mutual_action_plan', title: '30-Day Go-Live Timeline' },
      { id: 'roi', kind: 'roi_calculator', title: 'CFO Payback Model' },
    ],
  },
  {
    slug: 'saas-trial-drop',
    name: 'SaaS Trial & Installer Drop',
    category: 'saas_trial' as const,
    description: 'Signed macOS/Windows/Linux installers + quick-start video + clickwrap trial terms.',
    blocks: [
      { id: 'hero', kind: 'hero', title: 'Your Verified Trial Kit' },
      { id: 'release', kind: 'signed_release', title: 'Signed Binary Downloads (SHA-256)' },
      { id: 'concierge', kind: 'ai_concierge', title: 'Ask-This-Room Technical Concierge' },
    ],
  },
  {
    slug: 'executive-qbr',
    name: 'Executive QBR & Expansion Hub',
    category: 'executive_qbr' as const,
    description: 'Quarterly ROI realized, Living Proof Graph metrics, and expansion pricing quote.',
    blocks: [
      { id: 'hero', kind: 'hero', title: 'Quarterly Business Review' },
      { id: 'metrics', kind: 'proof_metrics', title: 'Realized Value & Adoption' },
      { id: 'quote', kind: 'modular_quote', title: 'Phase 2 Expansion Quote' },
    ],
  },
  {
    slug: 'abm-microsite',
    name: '1-to-1 ABM Account Microsite',
    category: 'abm_microsite' as const,
    description: 'Firmographic hero + industry peer case study + 1-click AE booking router.',
    blocks: [
      { id: 'hero', kind: 'hero', title: 'Tailored For Your Operations Team' },
      { id: 'proof', kind: 'case_study', title: 'Peer Benchmark Proof' },
      { id: 'booking', kind: 'smart_booking', title: 'Book 20-Min Architecture Session' },
    ],
  },
] as const;
