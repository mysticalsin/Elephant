import {
  base64url,
  constantTimeEqual,
  encryptShareToken,
  newId,
  newShareToken,
  randomToken,
  sha256Hex,
} from '@vision/core';
import {
  library,
  schema,
  shares,
  users,
  videos,
  type Chapter,
  type TranscriptSegment,
} from '@vision/db';
import type {
  CompanyRecord,
  ContactRecord,
  DealRecord,
  OutboxMessageRecord,
  PipelineRecord,
} from '@vision/gtm-contract';
import { eq } from 'drizzle-orm';
import { ensureScope } from '../access-scope.js';
import type { AppDeps } from '../deps.js';
import { presentStaff } from '../middleware/session.js';
import type { StaffUser } from '../types.js';
import {
  computeApprovalHash,
  computeApprovalScopeHash,
  evaluateHumanizer,
  extractWorkersAiText,
  scanTextForThreats,
  WORKERS_AI_DRAFT_MODEL,
} from './ai-engine.js';
import type { StudioLandingRecord } from './ai-gateway.js';
import type { EventProspectRecord, EventRecord } from './event-planning.js';
import {
  enforceAiGovernance,
  isForbiddenByOwnership,
  recordAiSpend,
} from './governance.js';
import {
  executeWorkflowRule,
  runLinkedinSkill,
  sweepAllSlaWorkflows,
} from './lifecycle-engine.js';
import type {
  MacroChannel,
  MacroChannelMessage,
  MacroDoc,
  MacroTask,
  MacroTaskPriority,
  MacroTaskStatus,
} from './macro-workspace.js';
import { listPlaneCyclesAndIntakeSummary } from './plane-delivery.js';
import type { LinkedinHookGoal } from './rain-playbooks-catalog.js';
import { RAIN_SHOWCASE_HLS_FILES } from './rain-video-assets.js';
import { seedTenantWorkspace, upgradeTenantWorkspaceV1ToV2 } from './seed.js';
import {
  appendAudit,
  ensureInitialized,
  ensureSchema,
  extractD1Client,
  getRecord,
  listRecords,
  newPrefixedId,
  nowIso,
  putRecord,
} from './store.js';

export const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-4-20250514';
export const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
export const ANTHROPIC_API_VERSION = '2023-06-01';
export const MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
export const MCP_SCOPES = ['elephant:read', 'elephant:write', 'elephant:videos'] as const;
export const MAX_DIRECT_VIDEO_BYTES = 24 * 1024 * 1024;
export const MAX_POSTER_BYTES = 4 * 1024 * 1024;

const OFFICIAL_CLAUDE_REDIRECT_URIS: ReadonlySet<string> = new Set([
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
]);

const ACCESS_TOKEN_TTL_SECONDS = 3600;
const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 3600;
const AUTH_CODE_TTL_MS = 5 * 60_000;
const MAX_MCP_LOG_ENTRIES = 100;
const MODEL_ID_RE = /^[a-zA-Z0-9._-]{3,80}$/;
const PKCE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43,128}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DAY_MS = 86_400_000;

export type ClaudeVideoTheme = 'rain-forest' | 'averse-noir' | 'warm-stone' | 'eclaircie';
export type ClaudeAspectRatio = '16:9' | '9:16';

export interface ClaudeStoryboardScene {
  id: string;
  title: string;
  headline: string;
  subtitle: string;
  statLabel?: string;
  statValue?: string;
  narration: string;
  durationSec: number;
}

export interface ClaudeVideoStoryboard {
  title: string;
  description: string;
  customerName?: string;
  theme: ClaudeVideoTheme;
  aspectRatio: ClaudeAspectRatio;
  scenes: ClaudeStoryboardScene[];
  generatedBy: string;
  prompt: string;
}

export interface OAuthClientRecord {
  client_id: string;
  client_secret_hash: string | null;
  client_name: string;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: 'none' | 'client_secret_post';
  scope: string;
  created_at: string;
}

export interface OAuthCodeRecord {
  id: string;
  code_hash: string;
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  code_challenge_method: 'S256';
  user_id: string;
  user_email: string;
  scope: string;
  expires_at: string;
  created_at: string;
}

export interface StoredMcpTokenRecord {
  id: string;
  kind: 'oauth' | 'personal';
  label: string;
  client_id: string | null;
  client_name: string | null;
  user_id: string;
  user_email: string;
  scope: string;
  token_hash: string;
  token_hint: string;
  refresh_token_hash: string | null;
  expires_at: string | null;
  refresh_expires_at: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
  last_used_at: string | null;
  call_count: number;
  created_at: string;
}

export interface SanitizedMcpTokenRecord {
  id: string;
  kind: 'oauth' | 'personal';
  label: string;
  client_id: string | null;
  client_name: string | null;
  clientName: string;
  user_id: string;
  user_email: string;
  scope: string;
  scopes: string[];
  token_hint: string;
  expires_at: string | null;
  expiresAt: string | null;
  revoked_at: string | null;
  revokedAt: string | null;
  last_used_at: string | null;
  lastUsedAt: string | null;
  call_count: number;
  created_at: string;
  createdAt: string;
}

interface StoredClaudeConfigRecord {
  id: string;
  user_id: string;
  user_email: string;
  api_key: string;
  key_preview: string;
  model: string;
  updated_at: string;
}

export interface ClaudeConfigSummary {
  configured: boolean;
  key_preview: string | null;
  model: string;
  updated_at: string | null;
}

export interface ClaudeMcpLogEntry {
  id: string;
  tool_name: string;
  user_id: string;
  user_email: string;
  token_id: string;
  status: 'ok' | 'error';
  duration_ms: number;
  summary: string;
  created_at: string;
}

export interface PublishedVideoResult {
  videoId: string;
  versionId: string;
  title: string;
  watchUrl: string;
  posterUrl: string;
  storageKey: string;
  bytesStored: number;
  hasDirectMedia: boolean;
  durationMs: number;
  storyboard: ClaudeVideoStoryboard;
  screening?: {
    shareId: string;
    url: string;
    recipientEmail: string;
  };
}

export class ClaudeMcpHttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly oauthError?: string | undefined;

  constructor(status: number, code: string, message: string, oauthError?: string) {
    super(message);
    this.name = 'ClaudeMcpHttpError';
    this.status = status;
    this.code = code;
    this.oauthError = oauthError;
  }
}

// ============================================================================
// Extended _gtm_edge_records persistence helpers
// ============================================================================

type ClaudeCollection =
  | 'oauth_clients'
  | 'oauth_codes'
  | 'oauth_tokens'
  | 'claude_config'
  | 'claude_mcp_logs';

async function listClaudeRecords<T>(
  d1: D1Database,
  tenantId: string,
  collection: ClaudeCollection,
): Promise<T[]> {
  const { results } = await d1
    .prepare(
      'SELECT data_json FROM _gtm_edge_records WHERE tenant_id = ? AND collection = ? ORDER BY created_at ASC, id ASC',
    )
    .bind(tenantId, collection)
    .all<{ data_json: string }>();
  return results.map((row) => JSON.parse(row.data_json) as T);
}

async function getClaudeRecord<T>(
  d1: D1Database,
  tenantId: string,
  collection: ClaudeCollection,
  id: string,
): Promise<T | null> {
  const row = await d1
    .prepare(
      'SELECT data_json FROM _gtm_edge_records WHERE tenant_id = ? AND collection = ? AND id = ?',
    )
    .bind(tenantId, collection, id)
    .first<{ data_json: string }>();
  if (!row) return null;
  return JSON.parse(row.data_json) as T;
}

async function putClaudeRecord<T>(
  d1: D1Database,
  tenantId: string,
  collection: ClaudeCollection,
  id: string,
  data: T,
  createdAt: string,
  updatedAt?: string,
): Promise<T> {
  const nextUpdated = updatedAt ?? createdAt;
  await d1
    .prepare(
      `INSERT INTO _gtm_edge_records (tenant_id, collection, id, data_json, is_sample, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, ?, ?)
       ON CONFLICT(tenant_id, collection, id)
       DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`,
    )
    .bind(tenantId, collection, id, JSON.stringify(data), createdAt, nextUpdated)
    .run();
  return data;
}

async function deleteClaudeRecord(
  d1: D1Database,
  tenantId: string,
  collection: ClaudeCollection,
  id: string,
): Promise<boolean> {
  const res = await d1
    .prepare('DELETE FROM _gtm_edge_records WHERE tenant_id = ? AND collection = ? AND id = ?')
    .bind(tenantId, collection, id)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

export async function ensureClaudeWorkspace(deps: AppDeps, tenantId: string): Promise<D1Database> {
  const d1 = extractD1Client(deps.db);
  const nowMs = deps.clock.now();
  await ensureInitialized(
    d1,
    tenantId,
    () => seedTenantWorkspace(d1, tenantId, nowMs, deps.config.appOrigin),
    () => upgradeTenantWorkspaceV1ToV2(d1, tenantId, nowMs, deps.config.appOrigin),
  );
  return d1;
}

// ============================================================================
// Pure formatting, sanitization & crypto utilities
// ============================================================================

function sanitizeCopy(raw: string): string {
  return raw
    .replace(/\s*[\u2014\u2013]\s*/g, ', ')
    .replace(/\s+--\s+/g, ', ')
    .replace(/\s+,/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeBase64ToBytes(rawBase64: string): Uint8Array {
  const clean = rawBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = sanitizeCopy(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['Elephant Rain Briefing'];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word.slice(0, maxChars);
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

function normalizeTheme(raw: unknown): ClaudeVideoTheme {
  if (
    raw === 'rain-forest' ||
    raw === 'averse-noir' ||
    raw === 'warm-stone' ||
    raw === 'eclaircie'
  ) {
    return raw;
  }
  return 'rain-forest';
}

function normalizeAspectRatio(raw: unknown): ClaudeAspectRatio {
  return raw === '9:16' ? '9:16' : '16:9';
}

function normalizeScopes(raw: unknown): string {
  const allowed = new Set<string>(MCP_SCOPES);
  const requested =
    typeof raw === 'string'
      ? raw
          .split(/\s+/)
          .map((s) => s.trim())
          .filter((s) => allowed.has(s))
      : [];
  if (requested.length === 0) return MCP_SCOPES.join(' ');
  return [...new Set(requested)].join(' ');
}

function normalizeStoryboardScenes(rawScenes: unknown, fallbackTitle: string): ClaudeStoryboardScene[] {
  const list = Array.isArray(rawScenes) ? rawScenes : [];
  const parsed: ClaudeStoryboardScene[] = [];
  for (let i = 0; i < list.length && parsed.length < 8; i += 1) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const title = sanitizeCopy(typeof obj.title === 'string' ? obj.title : `Scene ${i + 1}`).slice(
      0,
      90,
    );
    const headline = sanitizeCopy(
      typeof obj.headline === 'string' ? obj.headline : title || fallbackTitle,
    ).slice(0, 120);
    const subtitle = sanitizeCopy(
      typeof obj.subtitle === 'string' ? obj.subtitle : 'Grounded in live Elephant workspace proof.',
    ).slice(0, 180);
    const narration = sanitizeCopy(
      typeof obj.narration === 'string' ? obj.narration : `${headline}. ${subtitle}`,
    ).slice(0, 420);
    const durationRaw = typeof obj.durationSec === 'number' ? obj.durationSec : 5;
    const durationSec = Math.max(2, Math.min(30, Math.round(durationRaw)));
    const statLabel =
      typeof obj.statLabel === 'string' && obj.statLabel.trim()
        ? sanitizeCopy(obj.statLabel).slice(0, 48)
        : undefined;
    const statValue =
      typeof obj.statValue === 'string' && obj.statValue.trim()
        ? sanitizeCopy(obj.statValue).slice(0, 32)
        : undefined;
    parsed.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 40) : `sc_${i + 1}`,
      title: title || `Scene ${i + 1}`,
      headline: headline || fallbackTitle,
      subtitle,
      ...(statLabel ? { statLabel } : {}),
      ...(statValue ? { statValue } : {}),
      narration,
      durationSec,
    });
  }
  if (parsed.length > 0) return parsed;
  return [
    {
      id: 'sc_1',
      title: 'Executive Opening',
      headline: fallbackTitle,
      subtitle: 'Sovereign enterprise proof curated in Elephant for Rain.',
      statLabel: 'Deployment Window',
      statValue: '6 Weeks',
      narration: `${fallbackTitle}. Built on sovereign Elephant proof and real pipeline telemetry.`,
      durationSec: 5,
    },
    {
      id: 'sc_2',
      title: 'Verified Commercial Proof',
      headline: 'Zero-Egress Governance Ready',
      subtitle: 'Human-approved outreach, audited deal rooms, and rights-cleared screenings.',
      statLabel: 'Audit Chain',
      statValue: 'SHA-256',
      narration: 'Every commercial proof asset is versioned, rights-cleared, and verified end to end.',
      durationSec: 5,
    },
  ];
}

export function normalizeStoryboardInput(
  raw: Record<string, unknown>,
  fallbackPrompt = 'Rain enterprise commercial briefing',
): ClaudeVideoStoryboard {
  const prompt = sanitizeCopy(
    typeof raw.prompt === 'string' && raw.prompt.trim() ? raw.prompt : fallbackPrompt,
  ).slice(0, 600);
  const title = sanitizeCopy(
    typeof raw.title === 'string' && raw.title.trim() ? raw.title : 'Rain Executive Briefing',
  ).slice(0, 120);
  const description = sanitizeCopy(
    typeof raw.description === 'string' && raw.description.trim()
      ? raw.description
      : `Elephant video briefing generated from live Rain workspace context: ${title}.`,
  ).slice(0, 500);
  const customerRaw =
    typeof raw.customerName === 'string'
      ? raw.customerName
      : typeof raw.customer_name === 'string'
        ? raw.customer_name
        : '';
  const customerName = customerRaw.trim() ? sanitizeCopy(customerRaw).slice(0, 90) : undefined;
  const theme = normalizeTheme(raw.theme);
  const aspectRatio = normalizeAspectRatio(raw.aspectRatio ?? raw.aspect_ratio);
  const generatedBy = sanitizeCopy(
    typeof raw.generatedBy === 'string' && raw.generatedBy.trim()
      ? raw.generatedBy
      : 'elephant-claude-studio',
  ).slice(0, 80);
  const scenes = normalizeStoryboardScenes(raw.scenes, title);
  return {
    title,
    description,
    ...(customerName ? { customerName } : {}),
    theme,
    aspectRatio,
    scenes,
    generatedBy,
    prompt,
  };
}

/** Redacts an Anthropic API key for safe display (`sk-ant-•••last4`). */
export function redactAnthropicApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length < 8) return 'sk-ant-\u2022\u2022\u2022';
  return `sk-ant-\u2022\u2022\u2022${trimmed.slice(-4)}`;
}

function sanitizeTokenRecord(record: StoredMcpTokenRecord): SanitizedMcpTokenRecord {
  const scopes = record.scope
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const clientName = record.client_name || record.label || 'Claude MCP Client';
  return {
    id: record.id,
    kind: record.kind,
    label: record.label,
    client_id: record.client_id,
    client_name: record.client_name,
    clientName,
    user_id: record.user_id,
    user_email: record.user_email,
    scope: record.scope,
    scopes,
    token_hint: record.token_hint,
    expires_at: record.expires_at,
    expiresAt: record.expires_at,
    revoked_at: record.revoked_at,
    revokedAt: record.revoked_at,
    last_used_at: record.last_used_at,
    lastUsedAt: record.last_used_at,
    call_count: record.call_count,
    created_at: record.created_at,
    createdAt: record.created_at,
  };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// ============================================================================
// Bespoke Rain Enterprise SVG Poster Generator (Rain Forest & Stone Palettes)
// ============================================================================

const RAIN_POSTER_PALETTES: Readonly<
  Record<
    ClaudeVideoTheme,
    { bgA: string; bgB: string; card: string; accent: string; text: string; muted: string; border: string }
  >
> = {
  'rain-forest': {
    bgA: '#0B211A',
    bgB: '#163D31',
    card: '#133228',
    accent: '#3FA77E',
    text: '#F6F3EC',
    muted: '#B2C9BF',
    border: '#2A5C4B',
  },
  'averse-noir': {
    bgA: '#0D1211',
    bgB: '#1A2321',
    card: '#161E1C',
    accent: '#D19A4A',
    text: '#F5F2EB',
    muted: '#A3B0AB',
    border: '#2E3B37',
  },
  'warm-stone': {
    bgA: '#F2EDE3',
    bgB: '#E4DCCB',
    card: '#FBF9F4',
    accent: '#184A3A',
    text: '#16201D',
    muted: '#596661',
    border: '#D0C6B3',
  },
  eclaircie: {
    bgA: '#F5F8F6',
    bgB: '#E3EFE8',
    card: '#FFFFFF',
    accent: '#1D5E49',
    text: '#12201B',
    muted: '#51665E',
    border: '#C6DDD0',
  },
};

/** Renders a static, zero-script Rain Enterprise SVG poster for exported storyboards. */
export function renderRainStoryboardPosterSvg(storyboard: ClaudeVideoStoryboard): string {
  const palette = RAIN_POSTER_PALETTES[storyboard.theme];
  const portrait = storyboard.aspectRatio === '9:16';
  const width = portrait ? 720 : 1280;
  const height = portrait ? 1280 : 720;
  const totalSec = storyboard.scenes.reduce((sum, s) => sum + Math.max(1, s.durationSec), 0);
  const titleLines = wrapLines(storyboard.title, portrait ? 24 : 34, 2);
  const firstScene = storyboard.scenes[0];
  const statLabel = firstScene?.statLabel ?? 'SCENES';
  const statValue = firstScene?.statValue ?? `${storyboard.scenes.length} Chapters`;
  const customerChip = storyboard.customerName
    ? `ELEPHANT  |  ${storyboard.customerName.toUpperCase()}`
    : 'ELEPHANT  |  RAIN ENTERPRISE';

  const padX = portrait ? 56 : 84;
  const titleY = portrait ? 340 : 250;
  const lineGap = portrait ? 68 : 74;

  const titleSvg = titleLines
    .map(
      (line, idx) =>
        `<text x="${padX}" y="${titleY + idx * lineGap}" fill="${palette.text}" font-family="Georgia, serif" font-size="${portrait ? 54 : 62}" font-weight="700">${escapeXml(line)}</text>`,
    )
    .join('\n  ');

  const subtitleLines = wrapLines(storyboard.description, portrait ? 38 : 66, 2);
  const subY = titleY + titleLines.length * lineGap + 24;
  const subSvg = subtitleLines
    .map(
      (line, idx) =>
        `<text x="${padX}" y="${subY + idx * 34}" fill="${palette.muted}" font-family="system-ui, -apple-system, sans-serif" font-size="24">${escapeXml(line)}</text>`,
    )
    .join('\n  ');

  const cardY = portrait ? 760 : 475;
  const cardW = width - padX * 2;
  const cardH = portrait ? 220 : 160;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="rainBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${palette.bgA}" />
      <stop offset="100%" stop-color="${palette.bgB}" />
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#rainBg)" />
  <circle cx="${width - 120}" cy="110" r="240" fill="${palette.accent}" fill-opacity="0.12" />
  <rect x="${padX}" y="${portrait ? 110 : 84}" width="${Math.min(cardW, 480)}" height="44" rx="22" fill="${palette.card}" stroke="${palette.border}" stroke-width="1.5" />
  <text x="${padX + 24}" y="${portrait ? 139 : 113}" fill="${palette.accent}" font-family="system-ui, -apple-system, sans-serif" font-size="16" font-weight="700" letter-spacing="1.4">${escapeXml(customerChip.slice(0, 48))}</text>
  ${titleSvg}
  ${subSvg}
  <rect x="${padX}" y="${cardY}" width="${cardW}" height="${cardH}" rx="20" fill="${palette.card}" stroke="${palette.border}" stroke-width="1.5" />
  <text x="${padX + 34}" y="${cardY + 54}" fill="${palette.muted}" font-family="system-ui, -apple-system, sans-serif" font-size="16" font-weight="600" letter-spacing="1.2">${escapeXml(statLabel.toUpperCase())}</text>
  <text x="${padX + 34}" y="${cardY + 114}" fill="${palette.accent}" font-family="Georgia, serif" font-size="48" font-weight="700">${escapeXml(statValue)}</text>
  <text x="${padX + cardW - 34}" y="${cardY + 110}" text-anchor="end" fill="${palette.muted}" font-family="system-ui, -apple-system, sans-serif" font-size="20">${storyboard.scenes.length} scenes | ${totalSec}s</text>
</svg>`;
}

// ============================================================================
// Direct Video Publishing to Elephant Storage & SQLite
// ============================================================================

export interface PublishVideoToStorageInput {
  deps: AppDeps;
  user: StaffUser;
  tenantId: string;
  storyboard: ClaudeVideoStoryboard;
  directMediaBytes?: Uint8Array | undefined;
  directContentType?: 'video/webm' | 'video/mp4' | undefined;
  posterBytes?: Uint8Array | undefined;
  posterContentType?: 'image/jpeg' | 'image/png' | 'image/svg+xml' | undefined;
  createScreeningForEmail?: string | undefined;
  origin?: string | undefined;
}

/**
 * Publishes a Claude-generated or uploaded video directly to Elephant object storage (R2)
 * and SQLite (`videos`, `video_versions`, `video_analysis`, `video_rights`, `search_chunks`),
 * writing playable Rain HLS baseline segments alongside optional direct WebM/MP4 bytes.
 */
export async function publishVideoToElephantStorage(
  input: PublishVideoToStorageInput,
): Promise<PublishedVideoResult> {
  const { deps, user, tenantId, storyboard } = input;
  const now = deps.clock.now();
  const nowStr = nowIso(now);
  const d1 = extractD1Client(deps.db);
  await ensureSchema(d1);

  const videoId = newId(now);
  const versionId = newId(now + 1);
  const prefix = `videos/${videoId}/versions/${versionId}/`;
  const hlsPrefix = `${prefix}hls/`;

  let bytesStored = 0;
  let hasDirectMedia = false;
  let directKey: string | null = null;
  let directExt: 'webm' | 'mp4' = 'webm';

  const writes: Promise<void>[] = [];

  if (input.directMediaBytes && input.directMediaBytes.byteLength > 0 && input.directContentType) {
    if (input.directMediaBytes.byteLength > MAX_DIRECT_VIDEO_BYTES) {
      throw new ClaudeMcpHttpError(
        400,
        'validation_error',
        `Direct video exceeds maximum size of ${MAX_DIRECT_VIDEO_BYTES} bytes.`,
      );
    }
    directExt = input.directContentType === 'video/mp4' ? 'mp4' : 'webm';
    directKey = `${prefix}direct.${directExt}`;
    hasDirectMedia = true;
    bytesStored += input.directMediaBytes.byteLength;
    writes.push(
      deps.storage.put(directKey, input.directMediaBytes, {
        contentType: input.directContentType,
      }),
    );
  }

  let posterKey: string;
  if (input.posterBytes && input.posterBytes.byteLength > 0) {
    if (input.posterBytes.byteLength > MAX_POSTER_BYTES) {
      throw new ClaudeMcpHttpError(
        400,
        'validation_error',
        `Poster exceeds maximum size of ${MAX_POSTER_BYTES} bytes.`,
      );
    }
    const posterType = input.posterContentType ?? 'image/jpeg';
    const posterExt =
      posterType === 'image/png' ? 'png' : posterType === 'image/svg+xml' ? 'svg' : 'jpg';
    posterKey = `${prefix}poster.${posterExt}`;
    bytesStored += input.posterBytes.byteLength;
    writes.push(deps.storage.put(posterKey, input.posterBytes, { contentType: posterType }));
  } else {
    const svg = renderRainStoryboardPosterSvg(storyboard);
    const svgBytes = new TextEncoder().encode(svg);
    posterKey = `${prefix}poster.svg`;
    bytesStored += svgBytes.byteLength;
    writes.push(deps.storage.put(posterKey, svgBytes, { contentType: 'image/svg+xml' }));
  }

  const storyboardKey = `${prefix}storyboard.json`;
  const storyboardBytes = new TextEncoder().encode(JSON.stringify(storyboard));
  bytesStored += storyboardBytes.byteLength;
  writes.push(
    deps.storage.put(storyboardKey, storyboardBytes, { contentType: 'application/json' }),
  );

  for (const hlsFile of RAIN_SHOWCASE_HLS_FILES) {
    const fileBytes = decodeBase64ToBytes(hlsFile.base64);
    bytesStored += fileBytes.byteLength;
    writes.push(
      deps.storage.put(`${prefix}${hlsFile.path}`, fileBytes, {
        contentType: hlsFile.contentType,
      }),
    );
  }

  await Promise.all(writes);

  const chapters: Chapter[] = [];
  const transcript: TranscriptSegment[] = [];
  let cursorMs = 0;
  for (const scene of storyboard.scenes) {
    const segMs = Math.max(1000, Math.round(scene.durationSec * 1000));
    chapters.push({
      startMs: cursorMs,
      title: scene.title || scene.headline,
    });
    transcript.push({
      startMs: cursorMs,
      endMs: cursorMs + segMs,
      text: scene.narration || `${scene.headline}. ${scene.subtitle}`,
    });
    cursorMs += segMs;
  }
  const durationMs = Math.max(4000, cursorMs);
  const width = storyboard.aspectRatio === '9:16' ? 720 : 1280;
  const height = storyboard.aspectRatio === '9:16' ? 1280 : 720;
  const summary = storyboard.description || storyboard.title;

  // Respect SQLite circular FK between videos and video_versions with PRAGMA foreign_keys = ON.
  await deps.db.insert(schema.videos).values({
    id: videoId,
    title: storyboard.title,
    description: storyboard.description,
    status: 'published',
    section: 'customers',
    serviceLineId: null,
    offerId: null,
    language: 'en',
    ownerUserId: user.id,
    currentVersionId: null,
    publishedVersionId: null,
    createdAt: now,
    updatedAt: now,
    publishedAt: now,
    archivedAt: null,
    createdBy: user.id,
    synthetic: false,
  });

  await deps.db.insert(schema.videoVersions).values({
    id: versionId,
    videoId,
    number: 1,
    status: 'ready',
    sourceKey: directKey ?? storyboardKey,
    sourceSize: bytesStored,
    sourceName: hasDirectMedia ? `elephant-claude.${directExt}` : 'elephant-storyboard.json',
    durationMs,
    width,
    height,
    hlsPrefix,
    posterKey,
    workflowId: null,
    error: null,
    createdAt: now,
    createdBy: user.id,
  });

  await deps.db
    .update(schema.videos)
    .set({
      currentVersionId: versionId,
      publishedVersionId: versionId,
      publishedAt: now,
      updatedAt: now,
    })
    .where(eq(schema.videos.id, videoId));

  await deps.db.insert(schema.videoAnalysis).values({
    versionId,
    transcript,
    ocr: [],
    summary,
    chapters,
    suggestions: {
      title: storyboard.title,
      description: storyboard.description,
      language: 'en',
    },
    languageDetected: 'en',
    models: {
      summary: storyboard.generatedBy,
    },
    createdAt: now,
  });

  await deps.db
    .insert(schema.videoRights)
    .values({
      videoId,
      status: 'cleared',
      audience: 'external',
      channels: ['link', 'email', 'meeting'],
      evidenceSource: 'Elephant Claude Video Studio Export',
      evidenceDate: now,
      caveats: null,
      approvedVersionId: versionId,
      reviewDueAt: null,
      expiresAt: null,
      ownerRole: user.role === 'admin' ? 'Founder' : 'Member',
      updatedAt: now,
      updatedBy: user.id,
    })
    .onConflictDoNothing();

  const chunkValues: (typeof schema.searchChunks.$inferInsert)[] = [
    {
      id: newId(now + 2),
      videoId,
      versionId,
      kind: 'summary',
      startMs: 0,
      endMs: durationMs,
      text: `${storyboard.title}. ${summary}`,
    },
    ...transcript.map((seg, idx) => ({
      id: newId(now + 3 + idx),
      videoId,
      versionId,
      kind: 'transcript' as const,
      startMs: seg.startMs,
      endMs: seg.endMs,
      text: seg.text,
    })),
  ];
  await deps.db.insert(schema.searchChunks).values(chunkValues);

  let linkedCustomerId: string | null = null;
  if (storyboard.customerName?.trim()) {
    const desiredName = storyboard.customerName.trim();
    const existingCustomers = await deps.db
      .select({ id: schema.customers.id, name: schema.customers.name })
      .from(schema.customers);
    const matched = existingCustomers.find(
      (c) => c.name.trim().toLowerCase() === desiredName.toLowerCase(),
    );
    if (matched) {
      linkedCustomerId = matched.id;
    } else {
      linkedCustomerId = newId(now + 50);
      await deps.db.insert(schema.customers).values({
        id: linkedCustomerId,
        name: desiredName,
        aliases: [],
        createdAt: now,
        createdBy: user.id,
      });
    }
    await deps.db
      .insert(schema.videoCustomers)
      .values({ videoId, customerId: linkedCustomerId })
      .onConflictDoNothing();
  }

  let screeningResult: PublishedVideoResult['screening'];
  if (input.createScreeningForEmail?.trim()) {
    const email = input.createScreeningForEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      throw new ClaudeMcpHttpError(
        400,
        'validation_error',
        'createScreeningForEmail must be a valid email address.',
      );
    }
    const { token, tokenHash } = await newShareToken();
    const shareId = await shares.createScreening(deps.db, {
      tokenHash,
      tokenEnc: await encryptShareToken(deps.config.secrets.shareLinkKey, token),
      createdBy: user.id,
      title: storyboard.title,
      message: storyboard.description,
      expiresAt: now + 30 * DAY_MS,
      watermark: true,
      namedAckAt: linkedCustomerId ? now : null,
      domainLock: null,
      accessMode: 'email',
      createdAt: now,
      videoIds: [videoId],
      recipients: [email],
      audits: [
        {
          actorType: 'user',
          actorId: user.id,
          action: 'share.create',
          targetType: 'share',
          targetId: '',
          metadata: {
            source: 'claude_video_export',
            videoCount: 1,
            recipientCount: 1,
          },
          at: now,
        },
      ],
    });
    const baseOrigin = (input.origin ?? deps.config.appOrigin).replace(/\/+$/, '');
    screeningResult = {
      shareId,
      url: `${baseOrigin}/s/${token}`,
      recipientEmail: email,
    };
  }

  const storageKey = directKey ?? `${hlsPrefix}master.m3u8`;

  await appendAudit(d1, {
    tenantId,
    action: 'claude.video.export',
    actorId: user.email,
    entityType: 'video',
    entityId: videoId,
    payload: {
      version_id: versionId,
      title: storyboard.title,
      storage_key: storageKey,
      bytes_stored: bytesStored,
      has_direct_media: hasDirectMedia,
      duration_ms: durationMs,
      generated_by: storyboard.generatedBy,
      screening_id: screeningResult?.shareId ?? null,
    },
    createdAt: nowStr,
  });

  return {
    videoId,
    versionId,
    title: storyboard.title,
    watchUrl: `/videos/${videoId}`,
    posterUrl: `/api/videos/${videoId}/poster`,
    storageKey,
    bytesStored,
    hasDirectMedia,
    durationMs,
    storyboard,
    ...(screeningResult ? { screening: screeningResult } : {}),
  };
}

// ============================================================================
// Anthropic Claude API Key Management & Storyboard Generation
// ============================================================================

function claudeConfigId(userId: string): string {
  return `cfg_${userId}`;
}

export async function getClaudeConfigSummary(
  d1: D1Database,
  tenantId: string,
  user: Pick<StaffUser, 'id'>,
): Promise<ClaudeConfigSummary> {
  await ensureSchema(d1);
  const stored = await getClaudeRecord<StoredClaudeConfigRecord>(
    d1,
    tenantId,
    'claude_config',
    claudeConfigId(user.id),
  );
  if (!stored || !stored.api_key) {
    return {
      configured: false,
      key_preview: null,
      model: DEFAULT_CLAUDE_MODEL,
      updated_at: null,
    };
  }
  return {
    configured: true,
    key_preview: redactAnthropicApiKey(stored.api_key),
    model: stored.model || DEFAULT_CLAUDE_MODEL,
    updated_at: stored.updated_at,
  };
}

export async function saveClaudeApiKey(
  d1: D1Database,
  tenantId: string,
  user: StaffUser,
  input: { api_key?: string; model?: string },
  nowMs: number,
): Promise<ClaudeConfigSummary> {
  await ensureSchema(d1);
  const apiKey = input.api_key?.trim() ?? '';
  if (!apiKey.startsWith('sk-ant-') || apiKey.length < 20 || apiKey.length > 260 || /\s/.test(apiKey)) {
    throw new ClaudeMcpHttpError(
      400,
      'validation_error',
      'Anthropic API key must start with "sk-ant-" and contain no whitespace.',
    );
  }
  const model = input.model?.trim() || DEFAULT_CLAUDE_MODEL;
  if (!MODEL_ID_RE.test(model)) {
    throw new ClaudeMcpHttpError(400, 'validation_error', 'Invalid Claude model identifier.');
  }
  const nowStr = nowIso(nowMs);
  const keyPreview = redactAnthropicApiKey(apiKey);
  const record: StoredClaudeConfigRecord = {
    id: claudeConfigId(user.id),
    user_id: user.id,
    user_email: user.email,
    api_key: apiKey,
    key_preview: keyPreview,
    model,
    updated_at: nowStr,
  };
  await putClaudeRecord(d1, tenantId, 'claude_config', record.id, record, nowStr, nowStr);
  await appendAudit(d1, {
    tenantId,
    action: 'claude.api_key.updated',
    actorId: user.email,
    entityType: 'claude_config',
    entityId: record.id,
    payload: { key_preview: keyPreview, model },
    createdAt: nowStr,
  });
  return {
    configured: true,
    key_preview: keyPreview,
    model,
    updated_at: nowStr,
  };
}

export async function deleteClaudeApiKey(
  d1: D1Database,
  tenantId: string,
  user: StaffUser,
  nowMs: number,
): Promise<{ configured: false }> {
  await ensureSchema(d1);
  const id = claudeConfigId(user.id);
  await deleteClaudeRecord(d1, tenantId, 'claude_config', id);
  await appendAudit(d1, {
    tenantId,
    action: 'claude.api_key.deleted',
    actorId: user.email,
    entityType: 'claude_config',
    entityId: id,
    payload: {},
    createdAt: nowIso(nowMs),
  });
  return { configured: false };
}

function extractFirstJsonObject(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function buildDeterministicRainStoryboard(opts: {
  prompt: string;
  title?: string | undefined;
  customerName?: string | undefined;
  theme: ClaudeVideoTheme;
  aspectRatio: ClaudeAspectRatio;
  dealSummary?: string | undefined;
  eventSummary?: string | undefined;
  pipelineCount: number;
  pipelineValueLabel: string;
}): ClaudeVideoStoryboard {
  const customer = opts.customerName?.trim() || 'Enterprise Leadership';
  const cleanTitle = sanitizeCopy(
    opts.title?.trim() || `${customer}: Rain Sovereign Proof Briefing`,
  ).slice(0, 110);
  const description = sanitizeCopy(
    `Executive video storyboard for ${customer} grounded in live Elephant workspace proof. ${opts.prompt}`,
  ).slice(0, 320);

  const scenes: ClaudeStoryboardScene[] = [
    {
      id: 'sc_1',
      title: 'Executive Thesis',
      headline: cleanTitle,
      subtitle: opts.dealSummary
        ? sanitizeCopy(opts.dealSummary).slice(0, 140)
        : `Curated commercial proof and sovereign rollout plan for ${customer}.`,
      statLabel: 'Active Pipeline',
      statValue: opts.pipelineValueLabel,
      narration: `Welcome ${customer}. Here is your tailored Rain executive briefing generated inside Elephant from live commercial proof.`,
      durationSec: 5,
    },
    {
      id: 'sc_2',
      title: 'Operational Proof',
      headline: 'Zero-Egress Security and Governance',
      subtitle:
        'Every video screening, proposal, and outreach draft passes cryptographic audit trails and human approval gates.',
      statLabel: 'Tracked Deals',
      statValue: `${opts.pipelineCount} Active`,
      narration:
        'Rain deploys with full European data sovereignty, verifiable SHA-256 audit logs, and zero unapproved outbound sends.',
      durationSec: 6,
    },
    {
      id: 'sc_3',
      title: 'Field & Commercial Momentum',
      headline: opts.eventSummary ? 'Live Field Alignment' : '6-Week Production Cutover',
      subtitle: opts.eventSummary
        ? sanitizeCopy(opts.eventSummary).slice(0, 140)
        : 'Dedicated technical deployment, rights-cleared customer stories, and executive deal room.',
      statLabel: 'Time to Value',
      statValue: '6 Weeks',
      narration: opts.eventSummary
        ? `Aligned directly with ${sanitizeCopy(opts.eventSummary)} and ready for immediate executive review.`
        : 'Our team moves from discovery to live sovereign production in six weeks with measurable buyer conversion proof.',
      durationSec: 6,
    },
    {
      id: 'sc_4',
      title: 'Next Step',
      headline: 'Review Your Screening Room',
      subtitle: 'Book your architecture walkthrough and confirm pilot milestones with the Rain team.',
      statLabel: 'Clearance',
      statValue: 'Verified',
      narration:
        'Explore the attached Elephant screening room and select a slot for our joint architecture review.',
      durationSec: 5,
    },
  ];

  return {
    title: cleanTitle,
    description,
    ...(opts.customerName?.trim() ? { customerName: sanitizeCopy(opts.customerName) } : {}),
    theme: opts.theme,
    aspectRatio: opts.aspectRatio,
    scenes,
    generatedBy: 'elephant-rain-deterministic',
    prompt: sanitizeCopy(opts.prompt).slice(0, 500),
  };
}

export interface GenerateStoryboardInput {
  deps: AppDeps;
  user: StaffUser;
  tenantId: string;
  prompt: string;
  title?: string | undefined;
  customerName?: string | undefined;
  dealId?: string | undefined;
  eventId?: string | undefined;
  theme?: ClaudeVideoTheme | undefined;
  aspectRatio?: ClaudeAspectRatio | undefined;
}

export async function generateClaudeStoryboard(input: GenerateStoryboardInput): Promise<{
  storyboard: ClaudeVideoStoryboard;
  engine: 'anthropic-claude' | 'workers-ai' | 'rain-deterministic';
  warningHeader: string | null;
}> {
  const { deps, user, tenantId } = input;
  const nowMs = deps.clock.now();
  const d1 = await ensureClaudeWorkspace(deps, tenantId);

  const gov = await enforceAiGovernance({
    d1,
    tenantId,
    user,
    feature: 'ai_generation',
    estimatedMicrocents: 4500,
    nowMs,
    action: 'claude.video.storyboard',
  });

  const [deals, companies, events, storedCfg] = await Promise.all([
    listRecords<DealRecord>(d1, tenantId, 'deals'),
    listRecords<CompanyRecord>(d1, tenantId, 'companies'),
    listRecords<EventRecord>(d1, tenantId, 'events'),
    getClaudeRecord<StoredClaudeConfigRecord>(d1, tenantId, 'claude_config', claudeConfigId(user.id)),
  ]);

  const theme = normalizeTheme(input.theme);
  const aspectRatio = normalizeAspectRatio(input.aspectRatio);
  const matchedDeal = input.dealId
    ? deals.find((d) => d.id === input.dealId)
    : input.customerName
      ? deals.find((d) =>
          d.title.toLowerCase().includes(input.customerName!.trim().toLowerCase()),
        )
      : deals[0];
  const matchedCompany = matchedDeal?.company_id
    ? companies.find((co) => co.id === matchedDeal.company_id)
    : input.customerName
      ? companies.find((co) =>
          co.name.toLowerCase().includes(input.customerName!.trim().toLowerCase()),
        )
      : undefined;
  const matchedEvent = input.eventId ? events.find((ev) => ev.id === input.eventId) : events[0];

  const resolvedCustomer = input.customerName?.trim() || matchedCompany?.name || undefined;
  const totalMinor = deals.reduce((sum, d) => sum + (d.amount_minor || 0), 0);
  const pipelineValueLabel =
    totalMinor >= 100_000_000
      ? `$${(totalMinor / 100_000_000).toFixed(1)}M`
      : `$${Math.round(totalMinor / 100).toLocaleString('en-US')}`;

  const crmContext = [
    `Workspace deals (${deals.length}, total ${pipelineValueLabel}):`,
    ...deals
      .slice(0, 5)
      .map(
        (d) =>
          `- ${d.title} (${d.currency} ${Math.round(d.amount_minor / 100)}, stage: ${d.stage})`,
      ),
    ...(matchedCompany
      ? [`Focus company: ${matchedCompany.name} (${matchedCompany.industry}, fit ${matchedCompany.fit_score})`]
      : []),
    ...(matchedEvent
      ? [`Focus event: ${matchedEvent.name} in ${matchedEvent.city} (${matchedEvent.start_date})`]
      : []),
  ].join('\n');

  const systemPrompt = [
    'You are the Elephant Video Storyboard Director for Rain Enterprise.',
    'Return ONLY a strict JSON object with keys: title, description, customerName, theme, aspectRatio, scenes.',
    'Each scene must have: id, title, headline, subtitle, statLabel, statValue, narration, durationSec (integer 4 to 10).',
    'Produce 3 to 5 crisp, executive scenes grounded in the provided live CRM data.',
    'Use pure Elephant and Rain branding only. Never use em dashes or fluff.',
  ].join(' ');

  const userPrompt = [
    `Brief: ${sanitizeCopy(input.prompt)}`,
    ...(input.title ? [`Preferred title: ${sanitizeCopy(input.title)}`] : []),
    ...(resolvedCustomer ? [`Customer: ${sanitizeCopy(resolvedCustomer)}`] : []),
    `Theme: ${theme}`,
    `Aspect ratio: ${aspectRatio}`,
    '',
    'Live Elephant CRM context:',
    crmContext,
  ].join('\n');

  let storyboard: ClaudeVideoStoryboard | null = null;
  let engine: 'anthropic-claude' | 'workers-ai' | 'rain-deterministic' = 'rain-deterministic';

  // 1. Primary engine: user-configured Anthropic Claude Messages API
  if (storedCfg?.api_key) {
    const fetcher = deps.gtmV2Proxy?.fetcher ?? globalThis.fetch;
    const model = storedCfg.model || DEFAULT_CLAUDE_MODEL;
    try {
      const response = await withTimeout(
        fetcher(ANTHROPIC_MESSAGES_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': storedCfg.api_key,
            'anthropic-version': ANTHROPIC_API_VERSION,
          },
          body: JSON.stringify({
            model,
            max_tokens: 1800,
            system: systemPrompt,
            messages: [{ role: 'user', content: userPrompt }],
          }),
        }),
        20_000,
        'Anthropic Claude API',
      );
      if (response.ok) {
        const data = (await response.json()) as {
          content?: Array<{ type?: string; text?: string }>;
        };
        const text = (data.content ?? [])
          .filter((block) => block.type === 'text' && typeof block.text === 'string')
          .map((block) => block.text)
          .join('\n');
        const parsed = extractFirstJsonObject(text);
        if (parsed) {
          storyboard = normalizeStoryboardInput(
            {
              ...parsed,
              title: input.title ?? parsed.title,
              customerName: resolvedCustomer ?? parsed.customerName,
              theme,
              aspectRatio,
              generatedBy: model,
              prompt: input.prompt,
            },
            input.prompt,
          );
          engine = 'anthropic-claude';
        }
      }
    } catch {
      // Fall through cleanly to Workers AI or deterministic Rain storyboard builder
    }
  }

  // 2. Fallback engine: Cloudflare Workers AI (bounded with timeout & max_tokens)
  if (!storyboard && deps.gtmV2Proxy?.workersAi) {
    const workersAi = deps.gtmV2Proxy.workersAi;
    try {
      const raw = await withTimeout(
        workersAi.run(WORKERS_AI_DRAFT_MODEL, {
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          max_tokens: 1200,
          temperature: 0.3,
        }),
        12_000,
        'Workers AI storyboard',
      );
      const text = extractWorkersAiText(raw);
      const parsed = text ? extractFirstJsonObject(text) : null;
      if (parsed) {
        storyboard = normalizeStoryboardInput(
          {
            ...parsed,
            title: input.title ?? parsed.title,
            customerName: resolvedCustomer ?? parsed.customerName,
            theme,
            aspectRatio,
            generatedBy: WORKERS_AI_DRAFT_MODEL,
            prompt: input.prompt,
          },
          input.prompt,
        );
        engine = 'workers-ai';
      }
    } catch {
      // Fall through to deterministic Rain storyboard builder
    }
  }

  // 3. Deterministic Rain CRM-grounded fallback (always succeeds cleanly)
  if (!storyboard) {
    storyboard = buildDeterministicRainStoryboard({
      prompt: input.prompt,
      title: input.title,
      customerName: resolvedCustomer,
      theme,
      aspectRatio,
      dealSummary: matchedDeal
        ? `${matchedDeal.title} (${matchedDeal.currency} ${Math.round(matchedDeal.amount_minor / 100)}, stage ${matchedDeal.stage})`
        : undefined,
      eventSummary: matchedEvent ? `${matchedEvent.name} in ${matchedEvent.city}` : undefined,
      pipelineCount: deals.length,
      pipelineValueLabel,
    });
    engine = 'rain-deterministic';
  }

  await recordAiSpend({
    d1,
    tenantId,
    user,
    microcents: 4500,
    action: 'claude.video.storyboard',
    nowMs,
  });

  return {
    storyboard,
    engine,
    warningHeader: gov.warningHeader,
  };
}

// ============================================================================
// OAuth 2.1 + PKCE S256 + Dynamic Client Registration (RFC 7591 / 8414 / 9728)
// ============================================================================

export function oauthProtectedResourceMetadata(origin: string) {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return {
    resource: `${cleanOrigin}/mcp`,
    authorization_servers: [cleanOrigin],
    bearer_methods_supported: ['header'],
    scopes_supported: [...MCP_SCOPES],
  };
}

export function oauthAuthorizationServerMetadata(origin: string) {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return {
    issuer: cleanOrigin,
    authorization_endpoint: `${cleanOrigin}/oauth/authorize`,
    token_endpoint: `${cleanOrigin}/oauth/token`,
    registration_endpoint: `${cleanOrigin}/oauth/register`,
    revocation_endpoint: `${cleanOrigin}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
    scopes_supported: [...MCP_SCOPES],
  };
}

/** Validates an OAuth redirect URI: allows only https: or loopback http://localhost / 127.0.0.1, zero fragments or credentials. */
export function isAllowedOAuthRedirectUri(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.username !== '' || parsed.password !== '' || parsed.hash !== '') {
    return false;
  }
  if (parsed.protocol === 'https:') {
    return parsed.hostname.length > 0;
  }
  if (parsed.protocol === 'http:') {
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  }
  return false;
}

export async function registerOAuthClient(
  d1: D1Database,
  tenantId: string,
  body: Record<string, unknown>,
  nowMs: number,
): Promise<Record<string, unknown>> {
  await ensureSchema(d1);
  const rawUris = body.redirect_uris;
  if (!Array.isArray(rawUris) || rawUris.length === 0 || rawUris.length > 10) {
    throw new ClaudeMcpHttpError(
      400,
      'invalid_redirect_uri',
      'redirect_uris must be a non-empty array of valid https or localhost URIs.',
      'invalid_redirect_uri',
    );
  }
  const redirectUris: string[] = [];
  for (const uri of rawUris) {
    if (typeof uri !== 'string' || !isAllowedOAuthRedirectUri(uri)) {
      throw new ClaudeMcpHttpError(
        400,
        'invalid_redirect_uri',
        'Every redirect_uri must be a valid https:// or http://localhost URI without fragments.',
        'invalid_redirect_uri',
      );
    }
    redirectUris.push(uri.trim());
  }

  const clientName = sanitizeCopy(
    typeof body.client_name === 'string' && body.client_name.trim()
      ? body.client_name
      : 'Claude Remote MCP Client',
  ).slice(0, 100);

  const authMethod =
    body.token_endpoint_auth_method === 'client_secret_post' ? 'client_secret_post' : 'none';
  const scope = normalizeScopes(body.scope);
  const clientId = newPrefixedId('elc');
  const rawClientSecret = authMethod === 'client_secret_post' ? `elcs_${randomToken(32)}` : null;
  const clientSecretHash = rawClientSecret ? await sha256Hex(rawClientSecret) : null;
  const nowStr = nowIso(nowMs);

  const clientRecord: OAuthClientRecord = {
    client_id: clientId,
    client_secret_hash: clientSecretHash,
    client_name: clientName,
    redirect_uris: [...new Set(redirectUris)],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: authMethod,
    scope,
    created_at: nowStr,
  };

  await putClaudeRecord(d1, tenantId, 'oauth_clients', clientId, clientRecord, nowStr, nowStr);

  return {
    client_id: clientId,
    ...(rawClientSecret ? { client_secret: rawClientSecret } : {}),
    client_id_issued_at: Math.floor(nowMs / 1000),
    client_name: clientRecord.client_name,
    redirect_uris: clientRecord.redirect_uris,
    grant_types: clientRecord.grant_types,
    response_types: clientRecord.response_types,
    token_endpoint_auth_method: clientRecord.token_endpoint_auth_method,
    scope: clientRecord.scope,
  };
}

export async function approveOAuthAuthorization(
  d1: D1Database,
  tenantId: string,
  user: StaffUser,
  body: Record<string, unknown>,
  nowMs: number,
): Promise<{ code: string; redirectUrl: string; expiresIn: number; scope: string }> {
  await ensureSchema(d1);
  const clientId = typeof body.client_id === 'string' ? body.client_id.trim() : '';
  const redirectUri = typeof body.redirect_uri === 'string' ? body.redirect_uri.trim() : '';
  const codeChallenge = typeof body.code_challenge === 'string' ? body.code_challenge.trim() : '';
  const methodRaw =
    typeof body.code_challenge_method === 'string' ? body.code_challenge_method.trim() : 'S256';
  const state = typeof body.state === 'string' ? body.state.trim().slice(0, 256) : '';

  if (!clientId) {
    throw new ClaudeMcpHttpError(400, 'invalid_client', 'client_id is required.', 'invalid_client');
  }
  const client = await getClaudeRecord<OAuthClientRecord>(d1, tenantId, 'oauth_clients', clientId);
  if (!client) {
    throw new ClaudeMcpHttpError(400, 'invalid_client', 'Unknown OAuth client_id.', 'invalid_client');
  }

  if (!redirectUri || !isAllowedOAuthRedirectUri(redirectUri)) {
    throw new ClaudeMcpHttpError(
      400,
      'invalid_redirect_uri',
      'redirect_uri is not a permitted OAuth callback URI.',
      'invalid_redirect_uri',
    );
  }
  const exactMatch = client.redirect_uris.includes(redirectUri);
  const officialClaudeMatch =
    OFFICIAL_CLAUDE_REDIRECT_URIS.has(redirectUri) &&
    client.redirect_uris.some((u) => OFFICIAL_CLAUDE_REDIRECT_URIS.has(u));
  if (!exactMatch && !officialClaudeMatch) {
    throw new ClaudeMcpHttpError(
      400,
      'invalid_redirect_uri',
      'redirect_uri does not match the registered client redirect_uris.',
      'invalid_redirect_uri',
    );
  }

  if (methodRaw !== 'S256') {
    throw new ClaudeMcpHttpError(
      400,
      'invalid_request',
      'Only PKCE code_challenge_method=S256 is supported.',
      'invalid_request',
    );
  }
  if (!PKCE_CHALLENGE_RE.test(codeChallenge)) {
    throw new ClaudeMcpHttpError(
      400,
      'invalid_request',
      'Valid PKCE S256 code_challenge is required.',
      'invalid_request',
    );
  }

  const scope = normalizeScopes(body.scope ?? client.scope);
  const rawCode = `elcode_${randomToken(32)}`;
  const codeHash = await sha256Hex(rawCode);
  const codeId = `oc_${codeHash.slice(0, 32)}`;
  const nowStr = nowIso(nowMs);
  const expiresAt = nowIso(nowMs + AUTH_CODE_TTL_MS);

  const codeRecord: OAuthCodeRecord = {
    id: codeId,
    code_hash: codeHash,
    client_id: client.client_id,
    redirect_uri: redirectUri,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    user_id: user.id,
    user_email: user.email,
    scope,
    expires_at: expiresAt,
    created_at: nowStr,
  };

  await putClaudeRecord(d1, tenantId, 'oauth_codes', codeId, codeRecord, nowStr, nowStr);

  await appendAudit(d1, {
    tenantId,
    action: 'claude.oauth.authorized',
    actorId: user.email,
    entityType: 'oauth_client',
    entityId: client.client_id,
    payload: { client_name: client.client_name, scope, redirect_uri: redirectUri },
    createdAt: nowStr,
  });

  const redirectTarget = new URL(redirectUri);
  redirectTarget.searchParams.set('code', rawCode);
  if (state) redirectTarget.searchParams.set('state', state);

  return {
    code: rawCode,
    redirectUrl: redirectTarget.toString(),
    expiresIn: Math.floor(AUTH_CODE_TTL_MS / 1000),
    scope,
  };
}

async function computePkceS256(verifier: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  );
  return base64url(digest);
}

async function verifyClientAuth(
  client: OAuthClientRecord,
  clientSecret: string,
): Promise<void> {
  if (client.token_endpoint_auth_method !== 'client_secret_post') return;
  if (!clientSecret || !client.client_secret_hash) {
    throw new ClaudeMcpHttpError(401, 'invalid_client', 'Client authentication failed.', 'invalid_client');
  }
  const secretHash = await sha256Hex(clientSecret);
  if (!constantTimeEqual(secretHash, client.client_secret_hash)) {
    throw new ClaudeMcpHttpError(401, 'invalid_client', 'Invalid client_secret.', 'invalid_client');
  }
}

export async function exchangeOAuthToken(
  d1: D1Database,
  tenantId: string,
  body: Record<string, string>,
  nowMs: number,
): Promise<{
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}> {
  await ensureSchema(d1);
  const grantType = (body.grant_type ?? '').trim();
  const nowStr = nowIso(nowMs);

  if (grantType === 'authorization_code') {
    const code = (body.code ?? '').trim();
    const redirectUri = (body.redirect_uri ?? '').trim();
    const codeVerifier = (body.code_verifier ?? '').trim();
    const clientId = (body.client_id ?? '').trim();
    const clientSecret = (body.client_secret ?? '').trim();

    if (!code || !redirectUri || !codeVerifier) {
      throw new ClaudeMcpHttpError(
        400,
        'invalid_request',
        'code, redirect_uri, and code_verifier are required.',
        'invalid_request',
      );
    }

    const codeHash = await sha256Hex(code);
    const codeId = `oc_${codeHash.slice(0, 32)}`;
    const codeRecord = await getClaudeRecord<OAuthCodeRecord>(d1, tenantId, 'oauth_codes', codeId);

    if (!codeRecord || !constantTimeEqual(codeRecord.code_hash, codeHash)) {
      throw new ClaudeMcpHttpError(
        400,
        'invalid_grant',
        'Authorization code is invalid or has already been used.',
        'invalid_grant',
      );
    }

    // Consume single-use code atomically right away so replay or brute force is impossible.
    const consumed = await deleteClaudeRecord(d1, tenantId, 'oauth_codes', codeId);
    if (!consumed) {
      throw new ClaudeMcpHttpError(
        400,
        'invalid_grant',
        'Authorization code has already been used.',
        'invalid_grant',
      );
    }

    if (Date.parse(codeRecord.expires_at) <= nowMs) {
      throw new ClaudeMcpHttpError(
        400,
        'invalid_grant',
        'Authorization code has expired.',
        'invalid_grant',
      );
    }

    if (clientId && clientId !== codeRecord.client_id) {
      throw new ClaudeMcpHttpError(
        400,
        'invalid_grant',
        'client_id does not match authorization code.',
        'invalid_grant',
      );
    }
    if (redirectUri !== codeRecord.redirect_uri) {
      throw new ClaudeMcpHttpError(
        400,
        'invalid_grant',
        'redirect_uri does not match authorization request.',
        'invalid_grant',
      );
    }

    const client = await getClaudeRecord<OAuthClientRecord>(
      d1,
      tenantId,
      'oauth_clients',
      codeRecord.client_id,
    );
    if (!client) {
      throw new ClaudeMcpHttpError(400, 'invalid_client', 'OAuth client not found.', 'invalid_client');
    }
    await verifyClientAuth(client, clientSecret);

    const computedChallenge = await computePkceS256(codeVerifier);
    if (!constantTimeEqual(computedChallenge, codeRecord.code_challenge)) {
      throw new ClaudeMcpHttpError(
        400,
        'invalid_grant',
        'PKCE code_verifier does not match code_challenge.',
        'invalid_grant',
      );
    }

    const accessToken = `elmcp_${randomToken(32)}`;
    const refreshToken = `elmcp_rt_${randomToken(32)}`;
    const [tokenHash, refreshTokenHash] = await Promise.all([
      sha256Hex(accessToken),
      sha256Hex(refreshToken),
    ]);

    const tokenRecord: StoredMcpTokenRecord = {
      id: newPrefixedId('mtok'),
      kind: 'oauth',
      label: client.client_name,
      client_id: client.client_id,
      client_name: client.client_name,
      user_id: codeRecord.user_id,
      user_email: codeRecord.user_email,
      scope: codeRecord.scope,
      token_hash: tokenHash,
      token_hint: `elmcp_\u2022\u2022\u2022${accessToken.slice(-4)}`,
      refresh_token_hash: refreshTokenHash,
      expires_at: nowIso(nowMs + ACCESS_TOKEN_TTL_SECONDS * 1000),
      refresh_expires_at: nowIso(nowMs + REFRESH_TOKEN_TTL_SECONDS * 1000),
      revoked_at: null,
      revoked_reason: null,
      last_used_at: null,
      call_count: 0,
      created_at: nowStr,
    };

    await putClaudeRecord(d1, tenantId, 'oauth_tokens', tokenRecord.id, tokenRecord, nowStr, nowStr);

    await appendAudit(d1, {
      tenantId,
      action: 'claude.oauth.token_issued',
      actorId: codeRecord.user_email,
      entityType: 'mcp_token',
      entityId: tokenRecord.id,
      payload: { client_id: client.client_id, scope: codeRecord.scope, grant_type: 'authorization_code' },
      createdAt: nowStr,
    });

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      scope: codeRecord.scope,
    };
  }

  if (grantType === 'refresh_token') {
    const rawRefresh = (body.refresh_token ?? '').trim();
    const clientId = (body.client_id ?? '').trim();
    const clientSecret = (body.client_secret ?? '').trim();
    if (!rawRefresh) {
      throw new ClaudeMcpHttpError(
        400,
        'invalid_request',
        'refresh_token is required.',
        'invalid_request',
      );
    }

    const refreshHash = await sha256Hex(rawRefresh);
    const allTokens = await listClaudeRecords<StoredMcpTokenRecord>(d1, tenantId, 'oauth_tokens');
    const existing = allTokens.find(
      (t) => t.refresh_token_hash !== null && constantTimeEqual(t.refresh_token_hash, refreshHash),
    );

    if (
      !existing ||
      existing.revoked_at !== null ||
      !existing.refresh_expires_at ||
      Date.parse(existing.refresh_expires_at) <= nowMs
    ) {
      throw new ClaudeMcpHttpError(
        400,
        'invalid_grant',
        'Refresh token is invalid, revoked, or expired.',
        'invalid_grant',
      );
    }

    if (clientId && existing.client_id && clientId !== existing.client_id) {
      throw new ClaudeMcpHttpError(
        400,
        'invalid_grant',
        'client_id does not match refresh token.',
        'invalid_grant',
      );
    }

    if (existing.client_id) {
      const client = await getClaudeRecord<OAuthClientRecord>(
        d1,
        tenantId,
        'oauth_clients',
        existing.client_id,
      );
      if (client) await verifyClientAuth(client, clientSecret);
    }

    // Rotate refresh token: revoke the old token record immediately.
    const revokedPrev: StoredMcpTokenRecord = {
      ...existing,
      revoked_at: nowStr,
      revoked_reason: 'rotated',
    };
    await putClaudeRecord(
      d1,
      tenantId,
      'oauth_tokens',
      existing.id,
      revokedPrev,
      existing.created_at,
      nowStr,
    );

    const nextAccess = `elmcp_${randomToken(32)}`;
    const nextRefresh = `elmcp_rt_${randomToken(32)}`;
    const [nextAccessHash, nextRefreshHash] = await Promise.all([
      sha256Hex(nextAccess),
      sha256Hex(nextRefresh),
    ]);

    const nextRecord: StoredMcpTokenRecord = {
      id: newPrefixedId('mtok'),
      kind: 'oauth',
      label: existing.label,
      client_id: existing.client_id,
      client_name: existing.client_name,
      user_id: existing.user_id,
      user_email: existing.user_email,
      scope: existing.scope,
      token_hash: nextAccessHash,
      token_hint: `elmcp_\u2022\u2022\u2022${nextAccess.slice(-4)}`,
      refresh_token_hash: nextRefreshHash,
      expires_at: nowIso(nowMs + ACCESS_TOKEN_TTL_SECONDS * 1000),
      refresh_expires_at: nowIso(nowMs + REFRESH_TOKEN_TTL_SECONDS * 1000),
      revoked_at: null,
      revoked_reason: null,
      last_used_at: null,
      call_count: 0,
      created_at: nowStr,
    };

    await putClaudeRecord(d1, tenantId, 'oauth_tokens', nextRecord.id, nextRecord, nowStr, nowStr);

    await appendAudit(d1, {
      tenantId,
      action: 'claude.oauth.token_rotated',
      actorId: existing.user_email,
      entityType: 'mcp_token',
      entityId: nextRecord.id,
      payload: { previous_token_id: existing.id, client_id: existing.client_id },
      createdAt: nowStr,
    });

    return {
      access_token: nextAccess,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: nextRefresh,
      scope: nextRecord.scope,
    };
  }

  throw new ClaudeMcpHttpError(
    400,
    'unsupported_grant_type',
    'Supported grant_type values are authorization_code and refresh_token.',
    'unsupported_grant_type',
  );
}

export async function revokeOAuthToken(
  d1: D1Database,
  tenantId: string,
  rawToken: string,
  nowMs: number,
): Promise<{ revoked: true }> {
  await ensureSchema(d1);
  const trimmed = rawToken.trim();
  if (!trimmed) return { revoked: true };
  const hash = await sha256Hex(trimmed);
  const nowStr = nowIso(nowMs);
  const allTokens = await listClaudeRecords<StoredMcpTokenRecord>(d1, tenantId, 'oauth_tokens');
  for (const token of allTokens) {
    const matchesAccess = constantTimeEqual(token.token_hash, hash);
    const matchesRefresh =
      token.refresh_token_hash !== null && constantTimeEqual(token.refresh_token_hash, hash);
    if ((matchesAccess || matchesRefresh) && token.revoked_at === null) {
      await putClaudeRecord(
        d1,
        tenantId,
        'oauth_tokens',
        token.id,
        { ...token, revoked_at: nowStr, revoked_reason: 'oauth_revoke' },
        token.created_at,
        nowStr,
      );
      await appendAudit(d1, {
        tenantId,
        action: 'claude.oauth.token_revoked',
        actorId: token.user_email,
        entityType: 'mcp_token',
        entityId: token.id,
        payload: { kind: token.kind },
        createdAt: nowStr,
      });
    }
  }
  return { revoked: true };
}

export async function mintPersonalMcpToken(
  d1: D1Database,
  tenantId: string,
  user: StaffUser,
  input: { label?: string; scope?: string; expires_in_days?: number },
  nowMs: number,
): Promise<{ token: string; record: SanitizedMcpTokenRecord }> {
  await ensureSchema(d1);
  const nowStr = nowIso(nowMs);
  const label = sanitizeCopy(input.label?.trim() || 'Claude Desktop Personal Token').slice(0, 80);
  const scope = normalizeScopes(input.scope);
  const expiresDays =
    typeof input.expires_in_days === 'number' && Number.isFinite(input.expires_in_days)
      ? Math.max(1, Math.min(365, Math.round(input.expires_in_days)))
      : 90;

  const rawToken = `elmcp_pat_${randomToken(32)}`;
  const tokenHash = await sha256Hex(rawToken);
  const record: StoredMcpTokenRecord = {
    id: newPrefixedId('mtok'),
    kind: 'personal',
    label,
    client_id: null,
    client_name: 'Personal MCP Token',
    user_id: user.id,
    user_email: user.email,
    scope,
    token_hash: tokenHash,
    token_hint: `elmcp_pat_\u2022\u2022\u2022${rawToken.slice(-4)}`,
    refresh_token_hash: null,
    expires_at: nowIso(nowMs + expiresDays * DAY_MS),
    refresh_expires_at: null,
    revoked_at: null,
    revoked_reason: null,
    last_used_at: null,
    call_count: 0,
    created_at: nowStr,
  };

  await putClaudeRecord(d1, tenantId, 'oauth_tokens', record.id, record, nowStr, nowStr);

  await appendAudit(d1, {
    tenantId,
    action: 'claude.token.created',
    actorId: user.email,
    entityType: 'mcp_token',
    entityId: record.id,
    payload: { label, scope, expires_in_days: expiresDays },
    createdAt: nowStr,
  });

  return { token: rawToken, record: sanitizeTokenRecord(record) };
}

export async function revokeMcpTokenById(
  d1: D1Database,
  tenantId: string,
  user: StaffUser,
  tokenId: string,
  nowMs: number,
): Promise<{ id: string; revoked: true }> {
  await ensureSchema(d1);
  const existing = await getClaudeRecord<StoredMcpTokenRecord>(
    d1,
    tenantId,
    'oauth_tokens',
    tokenId,
  );
  if (!existing) {
    throw new ClaudeMcpHttpError(404, 'not_found', 'MCP token not found.');
  }
  if (isForbiddenByOwnership(user, existing.user_id)) {
    throw new ClaudeMcpHttpError(
      403,
      'forbidden',
      'You do not have permission to revoke another user token.',
    );
  }
  const nowStr = nowIso(nowMs);
  await putClaudeRecord(
    d1,
    tenantId,
    'oauth_tokens',
    tokenId,
    { ...existing, revoked_at: nowStr, revoked_reason: 'manual_revoke' },
    existing.created_at,
    nowStr,
  );
  await appendAudit(d1, {
    tenantId,
    action: 'claude.token.revoked',
    actorId: user.email,
    entityType: 'mcp_token',
    entityId: tokenId,
    payload: { owner_user_id: existing.user_id },
    createdAt: nowStr,
  });
  return { id: tokenId, revoked: true };
}

export async function listUserMcpTokens(
  d1: D1Database,
  tenantId: string,
  user: Pick<StaffUser, 'id'>,
): Promise<SanitizedMcpTokenRecord[]> {
  await ensureSchema(d1);
  const allTokens = await listClaudeRecords<StoredMcpTokenRecord>(d1, tenantId, 'oauth_tokens');
  return allTokens
    .filter((t) => t.user_id === user.id && t.revoked_reason !== 'rotated')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(sanitizeTokenRecord);
}

/** Verifies a Bearer token against SHA-256 hashes in SQLite and resolves the live non-disabled StaffUser. */
export async function verifyMcpBearerToken(
  deps: AppDeps,
  tenantId: string,
  authHeader: string | undefined | null,
): Promise<{ user: StaffUser; tokenRecord: StoredMcpTokenRecord } | null> {
  if (!authHeader) return null;
  const match = authHeader.trim().match(/^Bearer\s+([^\s]+)$/i);
  const rawToken = match?.[1]?.trim();
  if (!rawToken || rawToken.length < 16) return null;

  const d1 = extractD1Client(deps.db);
  await ensureSchema(d1);
  const tokenHash = await sha256Hex(rawToken);
  const nowMs = deps.clock.now();
  const nowStr = nowIso(nowMs);

  const allTokens = await listClaudeRecords<StoredMcpTokenRecord>(d1, tenantId, 'oauth_tokens');
  const matched = allTokens.find((t) => constantTimeEqual(t.token_hash, tokenHash));
  if (!matched) return null;
  if (matched.revoked_at !== null) return null;
  if (matched.expires_at !== null && Date.parse(matched.expires_at) <= nowMs) return null;

  const liveUser = await users.findById(deps.db, matched.user_id);
  if (!liveUser || liveUser.disabledAt !== null) return null;

  try {
    await ensureScope(deps, liveUser.id);
  } catch {
    // Scope refresh is best-effort; live sections are still resolved from DB below.
  }

  const staffUser = await presentStaff(deps, liveUser);

  const updatedToken: StoredMcpTokenRecord = {
    ...matched,
    last_used_at: nowStr,
    call_count: (matched.call_count ?? 0) + 1,
  };
  await putClaudeRecord(
    d1,
    tenantId,
    'oauth_tokens',
    matched.id,
    updatedToken,
    matched.created_at,
    nowStr,
  );

  return { user: staffUser, tokenRecord: updatedToken };
}

// ============================================================================
// MCP Tool Definitions (20 Live Elephant Tools)
// ============================================================================

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, Record<string, unknown>>;
    required?: readonly string[];
  };
}

export const MCP_TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
  {
    name: 'elephant_workspace_overview',
    description:
      'Get a live overview of the Elephant workspace: CRM pipeline totals, contacts, tasks, docs, events, landings, pending approvals, and published videos.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'elephant_list_deals',
    description: 'List CRM deals in Elephant with optional filtering by stage, company_id, or search query.',
    inputSchema: {
      type: 'object',
      properties: {
        stage: { type: 'string', description: 'Optional stage filter (e.g. new, sql, proposal, won)' },
        company_id: { type: 'string', description: 'Optional company ID filter' },
        search: { type: 'string', description: 'Optional title substring search' },
        limit: { type: 'number', description: 'Max deals to return (default 25)' },
      },
    },
  },
  {
    name: 'elephant_create_deal',
    description: 'Create a new deal in Elephant Contacts & Deals pipeline.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Deal title' },
        pipeline_id: { type: 'string', description: 'Optional pipeline ID (defaults to primary pipeline)' },
        company_id: { type: 'string', description: 'Optional company ID' },
        primary_contact_id: { type: 'string', description: 'Optional primary contact ID' },
        stage: { type: 'string', description: 'Initial stage (default new)' },
        amount_minor: { type: 'number', description: 'Deal amount in minor currency units (cents)' },
        currency: { type: 'string', description: '3-letter currency code (default USD)' },
      },
      required: ['title'],
    },
  },
  {
    name: 'elephant_update_deal_stage',
    description: 'Move an existing Elephant deal to a new pipeline stage.',
    inputSchema: {
      type: 'object',
      properties: {
        deal_id: { type: 'string', description: 'Deal ID to update' },
        target_stage: { type: 'string', description: 'Target stage name' },
      },
      required: ['deal_id', 'target_stage'],
    },
  },
  {
    name: 'elephant_list_contacts',
    description: 'List CRM contacts in Elephant filtered by company_id, stage, or search query.',
    inputSchema: {
      type: 'object',
      properties: {
        company_id: { type: 'string', description: 'Optional company ID filter' },
        stage: { type: 'string', description: 'Optional contact stage filter' },
        search: { type: 'string', description: 'Search by name, email, or title' },
        limit: { type: 'number', description: 'Max contacts to return (default 25)' },
      },
    },
  },
  {
    name: 'elephant_create_contact',
    description: 'Create a new CRM contact in Elephant.',
    inputSchema: {
      type: 'object',
      properties: {
        full_name: { type: 'string', description: 'Contact full name' },
        primary_email: { type: 'string', description: 'Contact email address' },
        title: { type: 'string', description: 'Job title' },
        company_id: { type: 'string', description: 'Optional linked company ID' },
        linkedin_url: { type: 'string', description: 'Optional LinkedIn profile URL' },
        stage: { type: 'string', description: 'Initial stage (default new)' },
      },
      required: ['full_name'],
    },
  },
  {
    name: 'elephant_list_tasks',
    description: 'List workspace tasks visible to the authenticated user.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Filter by todo, in_progress, or done' },
        priority: { type: 'string', description: 'Filter by urgent, high, medium, or low' },
        limit: { type: 'number', description: 'Max tasks to return (default 25)' },
      },
    },
  },
  {
    name: 'elephant_create_task',
    description: 'Create a new task in Elephant Workspace Tasks owned by the authenticated user.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Task title' },
        description: { type: 'string', description: 'Optional task description' },
        priority: { type: 'string', description: 'urgent, high, medium, or low' },
        status: { type: 'string', description: 'todo, in_progress, or done' },
        due_date: { type: 'string', description: 'Optional ISO date string' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags' },
      },
      required: ['title'],
    },
  },
  {
    name: 'elephant_update_task',
    description: 'Update an existing Elephant workspace task status, priority, title, or due date.',
    inputSchema: {
      type: 'object',
      properties: {
        task_id: { type: 'string', description: 'Task ID' },
        title: { type: 'string', description: 'Updated title' },
        description: { type: 'string', description: 'Updated description' },
        status: { type: 'string', description: 'todo, in_progress, or done' },
        priority: { type: 'string', description: 'urgent, high, medium, or low' },
        due_date: { type: 'string', description: 'Updated due date' },
      },
      required: ['task_id'],
    },
  },
  {
    name: 'elephant_list_events',
    description: 'List field events and conferences tracked in Elephant Events.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Filter by upcoming, live, completed, or archived' },
        search: { type: 'string', description: 'Filter by event name or city' },
        limit: { type: 'number', description: 'Max events to return (default 25)' },
      },
    },
  },
  {
    name: 'elephant_list_event_attendees',
    description: 'List prospects and attendees discovered for a field event.',
    inputSchema: {
      type: 'object',
      properties: {
        event_id: { type: 'string', description: 'Optional event ID filter' },
        status: { type: 'string', description: 'Optional prospect status filter' },
        signal_tier: { type: 'string', description: 'Optional signal tier filter' },
        limit: { type: 'number', description: 'Max attendees to return (default 30)' },
      },
    },
  },
  {
    name: 'elephant_list_docs',
    description: 'List Elephant workspace documents visible to the authenticated user.',
    inputSchema: {
      type: 'object',
      properties: {
        folder: { type: 'string', description: 'Optional folder filter' },
        search: { type: 'string', description: 'Optional title or content search' },
        limit: { type: 'number', description: 'Max documents to return (default 25)' },
      },
    },
  },
  {
    name: 'elephant_create_doc',
    description: 'Create a new Markdown document in Elephant Docs owned by the authenticated user.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Document title' },
        content_md: { type: 'string', description: 'Markdown body' },
        folder: { type: 'string', description: 'Folder name (default Deal Craft)' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags' },
      },
      required: ['title', 'content_md'],
    },
  },
  {
    name: 'elephant_post_message',
    description: 'Post a message to an Elephant workspace channel.',
    inputSchema: {
      type: 'object',
      properties: {
        channel_id: { type: 'string', description: 'Target channel ID or slug (defaults to first channel)' },
        body: { type: 'string', description: 'Message text' },
        parent_id: { type: 'string', description: 'Optional parent message ID for threaded replies' },
      },
      required: ['body'],
    },
  },
  {
    name: 'elephant_draft_outreach',
    description:
      'Queue a human-gated outbound outreach draft (strictly status=needs_approval; never auto-sends).',
    inputSchema: {
      type: 'object',
      properties: {
        recipient: { type: 'string', description: 'Recipient email or LinkedIn handle' },
        subject: { type: 'string', description: 'Email subject line' },
        body_text: { type: 'string', description: 'Outreach message body' },
        channel: { type: 'string', description: 'email or linkedin_dm (default email)' },
        contact_id: { type: 'string', description: 'Optional linked contact ID' },
        company_id: { type: 'string', description: 'Optional linked company ID' },
        booking_url: { type: 'string', description: 'Optional booking URL' },
      },
      required: ['recipient', 'body_text'],
    },
  },
  {
    name: 'elephant_list_videos',
    description: 'List published videos in the Elephant Video Library.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max videos to return (default 20)' },
      },
    },
  },
  {
    name: 'elephant_generate_and_export_video',
    description:
      'Generate a Rain Enterprise video storyboard with Claude/AI and immediately publish it to Elephant storage and the Video Library.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Creative brief or commercial narrative prompt' },
        title: { type: 'string', description: 'Optional video title' },
        customer_name: { type: 'string', description: 'Optional customer or target account name' },
        deal_id: { type: 'string', description: 'Optional Elephant deal ID for grounding' },
        event_id: { type: 'string', description: 'Optional Elephant event ID for grounding' },
        theme: {
          type: 'string',
          description: 'rain-forest, averse-noir, warm-stone, or eclaircie',
        },
        aspect_ratio: { type: 'string', description: '16:9 or 9:16' },
        create_screening_for_email: {
          type: 'string',
          description: 'Optional buyer email to create a screening link automatically',
        },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'elephant_upload_video_to_storage',
    description:
      'Upload a base64-encoded WebM or MP4 video (plus optional poster and storyboard) directly to Elephant R2 storage and publish it to the Video Library.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Video title' },
        description: { type: 'string', description: 'Video description' },
        customer_name: { type: 'string', description: 'Optional customer name' },
        video_base64: { type: 'string', description: 'Base64-encoded WebM or MP4 bytes' },
        video_content_type: { type: 'string', description: 'video/webm or video/mp4 (default video/webm)' },
        poster_base64: { type: 'string', description: 'Optional base64-encoded JPEG/PNG/SVG poster' },
        poster_content_type: { type: 'string', description: 'Optional poster MIME type' },
        theme: { type: 'string', description: 'rain-forest, averse-noir, warm-stone, or eclaircie' },
        aspect_ratio: { type: 'string', description: '16:9 or 9:16' },
        create_screening_for_email: {
          type: 'string',
          description: 'Optional buyer email to create a screening link automatically',
        },
      },
      required: ['title', 'video_base64'],
    },
  },
  {
    name: 'elephant_create_screening',
    description: 'Create an interactive Elephant Screening share link for one or more published videos.',
    inputSchema: {
      type: 'object',
      properties: {
        video_ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'Published Elephant video ULIDs',
        },
        recipients: {
          type: 'array',
          items: { type: 'string' },
          description: 'Recipient email addresses',
        },
        title: { type: 'string', description: 'Optional screening room title' },
        message: { type: 'string', description: 'Optional note shown to buyers' },
        expiry_days: { type: 'number', description: 'Link expiry in days (default 30)' },
      },
      required: ['video_ids', 'recipients'],
    },
  },
  {
    name: 'elephant_list_landings',
    description: 'List Elephant Studio Landing Pages visible to the authenticated user.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Filter by draft or published' },
        limit: { type: 'number', description: 'Max landing pages to return (default 25)' },
      },
    },
  },
  {
    name: 'elephant_run_workflow',
    description:
      'Evaluate and execute an Elephant revenue workflow rule (supports dry_run preview, single rule_id run, or sweep_all across all enabled SLA guards).',
    inputSchema: {
      type: 'object',
      properties: {
        rule_id: {
          type: 'string',
          description: 'Specific workflow rule ID (e.g. wf_hot_proof_room). Omit with sweep_all=true to sweep all enabled rules.',
        },
        dry_run: {
          type: 'boolean',
          description: 'When true, previews matched entities without mutating workspace tasks, outbox drafts, or channel messages.',
        },
        sweep_all: {
          type: 'boolean',
          description: 'When true, runs all enabled SLA workflow rules in one sweep.',
        },
      },
    },
  },
  {
    name: 'elephant_list_cycles_and_intake',
    description:
      'List Elephant delivery cycles (with live burndown curves), initiative modules, and triage intake items (auto-unsnoozing expired snoozed items).',
    inputSchema: {
      type: 'object',
      properties: {
        include_burndown: {
          type: 'boolean',
          description: 'Include daily burndown series per cycle (default true).',
        },
        intake_status: {
          type: 'string',
          description: 'Optional intake filter: pending, snoozed, accepted, duplicate, or declined.',
        },
      },
    },
  },
  {
    name: 'elephant_run_linkedin_skill',
    description:
      'Run any of the 12 MIT-licensed LinkedIn marketing skills with 2026 hook formulas, V3 anti-AI-tell humanizer audit, and optional approval-outbox queueing (strictly needs_approval).',
    inputSchema: {
      type: 'object',
      properties: {
        skill_id: {
          type: 'string',
          description:
            'LinkedIn skill ID (e.g. rain.linkedin.post-writer, rain.linkedin.humanizer, rain.linkedin.comment-drafter, rain.linkedin.content-planner).',
        },
        topic: { type: 'string', description: 'Core topic, product angle, or campaign theme.' },
        source_text: {
          type: 'string',
          description: 'Optional existing post, comment, profile bio, or draft to transform/audit.',
        },
        hook_formula_id: {
          type: 'string',
          description: 'Optional canonical 2026 hook formula code (F1 through F20).',
        },
        goal: {
          type: 'string',
          description: 'Engagement goal: comments, reposts, likes, or saves.',
        },
        audience: { type: 'string', description: 'Target B2B audience description.' },
        queue_for_approval: {
          type: 'boolean',
          description: 'When true, queues the cleaned draft in Elephant Governed Approval Outbox as needs_approval.',
        },
      },
      required: ['skill_id'],
    },
  },
];

// ============================================================================
// MCP Tool Execution
// ============================================================================

async function recordMcpToolLog(
  d1: D1Database,
  tenantId: string,
  entry: ClaudeMcpLogEntry,
): Promise<void> {
  await putClaudeRecord(d1, tenantId, 'claude_mcp_logs', entry.id, entry, entry.created_at);
  const allLogs = await listClaudeRecords<ClaudeMcpLogEntry>(d1, tenantId, 'claude_mcp_logs');
  if (allLogs.length > MAX_MCP_LOG_ENTRIES) {
    const sorted = [...allLogs].sort(
      (a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
    );
    for (const stale of sorted.slice(MAX_MCP_LOG_ENTRIES)) {
      await deleteClaudeRecord(d1, tenantId, 'claude_mcp_logs', stale.id);
    }
  }
}

function clampLimit(raw: unknown, fallback: number, max = 100): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.max(1, Math.min(max, Math.round(raw)));
}

function asString(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

async function executeMcpTool(opts: {
  deps: AppDeps;
  d1: D1Database;
  tenantId: string;
  user: StaffUser;
  origin: string;
  toolName: string;
  args: Record<string, unknown>;
}): Promise<unknown> {
  const { deps, d1, tenantId, user, origin, toolName, args } = opts;
  const nowMs = deps.clock.now();
  const nowStr = nowIso(nowMs);
  const actorName = user.name?.trim() || user.email;

  switch (toolName) {
    case 'elephant_workspace_overview': {
      const [companies, contacts, deals, tasks, docs, events, landings, outbox, videoPage] =
        await Promise.all([
          listRecords<CompanyRecord>(d1, tenantId, 'companies'),
          listRecords<ContactRecord>(d1, tenantId, 'contacts'),
          listRecords<DealRecord>(d1, tenantId, 'deals'),
          listRecords<MacroTask>(d1, tenantId, 'workspace_tasks'),
          listRecords<MacroDoc>(d1, tenantId, 'workspace_docs'),
          listRecords<EventRecord>(d1, tenantId, 'events'),
          listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings'),
          listRecords<OutboxMessageRecord>(d1, tenantId, 'outbox'),
          videos.listPublished(deps.db, { scope: { kind: 'library' }, limit: 25 }),
        ]);
      const visibleTasks = tasks.filter((t) => !isForbiddenByOwnership(user, t.owner_user_id));
      const visibleDocs = docs.filter((doc) => !isForbiddenByOwnership(user, doc.owner_user_id));
      const visibleLandings = landings.filter((l) => !isForbiddenByOwnership(user, l.owner_user_id));
      const totalPipelineMinor = deals
        .filter((d) => d.stage !== 'lost')
        .reduce((acc, d) => acc + (d.amount_minor || 0), 0);

      return {
        workspace: 'Elephant by Rain',
        actor: { id: user.id, email: user.email, role: user.role },
        counts: {
          companies: companies.filter((c) => !c.hidden).length,
          contacts: contacts.filter((c) => !c.hidden).length,
          deals: deals.length,
          open_tasks: visibleTasks.filter((t) => t.status !== 'done').length,
          docs: visibleDocs.length,
          events: events.length,
          landings: visibleLandings.length,
          outbox_needs_approval: outbox.filter((m) => m.status === 'needs_approval').length,
          published_videos: videoPage.items.length,
        },
        pipeline_total_minor: totalPipelineMinor,
        top_deals: deals.slice(0, 5).map((d) => ({
          id: d.id,
          title: d.title,
          stage: d.stage,
          amount_minor: d.amount_minor,
          currency: d.currency,
        })),
      };
    }

    case 'elephant_list_deals': {
      let deals = await listRecords<DealRecord>(d1, tenantId, 'deals');
      const stage = asString(args.stage).toLowerCase();
      const companyId = asString(args.company_id);
      const search = asString(args.search).toLowerCase();
      if (stage) deals = deals.filter((d) => d.stage.toLowerCase() === stage);
      if (companyId) deals = deals.filter((d) => d.company_id === companyId);
      if (search) deals = deals.filter((d) => d.title.toLowerCase().includes(search));
      const limit = clampLimit(args.limit, 25);
      return { total: deals.length, items: deals.slice(0, limit) };
    }

    case 'elephant_create_deal': {
      const title = sanitizeCopy(asString(args.title));
      if (!title) throw new Error('title is required.');
      const pipelines = await listRecords<PipelineRecord>(d1, tenantId, 'pipelines');
      const pipelineId = asString(args.pipeline_id) || pipelines[0]?.id || 'pipe_default';
      const stage = asString(args.stage) || 'new';
      const existingDeals = (await listRecords<DealRecord>(d1, tenantId, 'deals')).filter(
        (d) => d.pipeline_id === pipelineId && d.stage === stage,
      );
      const deal: DealRecord = {
        id: newPrefixedId('deal'),
        tenant_id: tenantId,
        pipeline_id: pipelineId,
        company_id: asString(args.company_id) || null,
        primary_contact_id: asString(args.primary_contact_id) || null,
        title,
        stage,
        amount_minor:
          typeof args.amount_minor === 'number' && Number.isFinite(args.amount_minor)
            ? Math.max(0, Math.round(args.amount_minor))
            : 0,
        currency: (asString(args.currency) || 'USD').toUpperCase(),
        lane_position: `m${String(existingDeals.length + 1).padStart(3, '0')}`,
        owner_user_id: user.email,
        revision: 1,
        vision_deal_room_id: null,
        custom_props: {},
        created_at: nowStr,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'deals', deal.id, deal, { isSample: false, createdAt: nowStr });
      await appendAudit(d1, {
        tenantId,
        action: 'crm.deal_created',
        actorId: user.email,
        principalKind: 'mcp_oauth',
        entityType: 'deal',
        entityId: deal.id,
        payload: { title: deal.title, stage: deal.stage, amount_minor: deal.amount_minor },
        createdAt: nowStr,
      });
      return deal;
    }

    case 'elephant_update_deal_stage': {
      const dealId = asString(args.deal_id);
      const targetStage = asString(args.target_stage);
      if (!dealId || !targetStage) throw new Error('deal_id and target_stage are required.');
      const existing = await getRecord<DealRecord>(d1, tenantId, 'deals', dealId);
      if (!existing) throw new Error(`Deal ${dealId} not found.`);
      const updated: DealRecord = {
        ...existing,
        stage: targetStage,
        revision: existing.revision + 1,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'deals', dealId, updated, {
        createdAt: existing.created_at,
        updatedAt: nowStr,
      });
      await appendAudit(d1, {
        tenantId,
        action: 'crm.deal_moved',
        actorId: user.email,
        principalKind: 'mcp_oauth',
        entityType: 'deal',
        entityId: dealId,
        payload: { from_stage: existing.stage, to_stage: targetStage, revision: updated.revision },
        createdAt: nowStr,
      });
      return updated;
    }

    case 'elephant_list_contacts': {
      let contacts = (await listRecords<ContactRecord>(d1, tenantId, 'contacts')).filter(
        (c) => !c.hidden,
      );
      const companyId = asString(args.company_id);
      const stage = asString(args.stage).toLowerCase();
      const search = asString(args.search).toLowerCase();
      if (companyId) contacts = contacts.filter((c) => c.company_id === companyId);
      if (stage) contacts = contacts.filter((c) => c.stage.toLowerCase() === stage);
      if (search) {
        contacts = contacts.filter(
          (c) =>
            c.full_name.toLowerCase().includes(search) ||
            (c.primary_email ?? '').toLowerCase().includes(search) ||
            c.title.toLowerCase().includes(search),
        );
      }
      const limit = clampLimit(args.limit, 25);
      return { total: contacts.length, items: contacts.slice(0, limit) };
    }

    case 'elephant_create_contact': {
      const fullName = sanitizeCopy(asString(args.full_name));
      if (!fullName) throw new Error('full_name is required.');
      const email = asString(args.primary_email).toLowerCase() || null;
      const linkedinUrl = asString(args.linkedin_url) || null;
      const record: ContactRecord = {
        id: newPrefixedId('ct'),
        tenant_id: tenantId,
        company_id: asString(args.company_id) || null,
        full_name: fullName,
        title: sanitizeCopy(asString(args.title)) || 'Executive',
        primary_email: email,
        email_status: email ? 'unverified' : 'missing',
        linkedin_url: linkedinUrl,
        linkedin_slug: linkedinUrl ? linkedinUrl.split('/').filter(Boolean).pop() ?? null : null,
        country_code: 'US',
        timezone: 'UTC',
        stage: asString(args.stage) || 'new',
        fit_score: 70,
        fit_breakdown_json: null,
        last_contacted_at: null,
        last_replied_at: null,
        hidden: false,
        custom_props: {},
        created_at: nowStr,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'contacts', record.id, record, {
        isSample: false,
        createdAt: nowStr,
      });
      await appendAudit(d1, {
        tenantId,
        action: 'crm.contact_created',
        actorId: user.email,
        principalKind: 'mcp_oauth',
        entityType: 'contact',
        entityId: record.id,
        payload: { full_name: record.full_name, company_id: record.company_id },
        createdAt: nowStr,
      });
      return record;
    }

    case 'elephant_list_tasks': {
      let tasks = (await listRecords<MacroTask>(d1, tenantId, 'workspace_tasks')).filter(
        (t) => !isForbiddenByOwnership(user, t.owner_user_id),
      );
      const status = asString(args.status);
      const priority = asString(args.priority);
      if (status) tasks = tasks.filter((t) => t.status === status);
      if (priority) tasks = tasks.filter((t) => t.priority === priority);
      const limit = clampLimit(args.limit, 25);
      return { total: tasks.length, items: tasks.slice(0, limit) };
    }

    case 'elephant_create_task': {
      const title = sanitizeCopy(asString(args.title));
      if (!title) throw new Error('title is required.');
      const rawStatus = asString(args.status);
      const status: MacroTaskStatus =
        rawStatus === 'in_progress' || rawStatus === 'done' ? rawStatus : 'todo';
      const rawPriority = asString(args.priority);
      const priority: MacroTaskPriority =
        rawPriority === 'urgent' ||
        rawPriority === 'high' ||
        rawPriority === 'medium' ||
        rawPriority === 'low'
          ? rawPriority
          : 'medium';
      const tags = Array.isArray(args.tags)
        ? args.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        : [];
      const task: MacroTask = {
        id: newPrefixedId('task'),
        tenant_id: tenantId,
        title,
        description: sanitizeCopy(asString(args.description)),
        status,
        priority,
        assignee_name: actorName,
        assignee_email: user.email,
        due_date: asString(args.due_date) || null,
        scheduled_slot: null,
        source_ref: null,
        tags,
        mentions: [],
        created_by: user.email,
        owner_user_id: user.id,
        created_at: nowStr,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'workspace_tasks', task.id, task, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });
      await appendAudit(d1, {
        tenantId,
        action: 'macro.task_created',
        actorId: user.email,
        principalKind: 'mcp_oauth',
        entityType: 'workspace_task',
        entityId: task.id,
        payload: { title: task.title, priority: task.priority },
        createdAt: nowStr,
      });
      return task;
    }

    case 'elephant_update_task': {
      const taskId = asString(args.task_id);
      if (!taskId) throw new Error('task_id is required.');
      const existing = await getRecord<MacroTask>(d1, tenantId, 'workspace_tasks', taskId);
      if (!existing) throw new Error(`Task ${taskId} not found.`);
      if (isForbiddenByOwnership(user, existing.owner_user_id)) {
        throw new Error('Forbidden: you do not have permission to modify another user task.');
      }
      const nextStatus = asString(args.status);
      const nextPriority = asString(args.priority);
      const updated: MacroTask = {
        ...existing,
        title: asString(args.title) ? sanitizeCopy(asString(args.title)) : existing.title,
        description:
          typeof args.description === 'string'
            ? sanitizeCopy(args.description)
            : existing.description,
        status:
          nextStatus === 'todo' || nextStatus === 'in_progress' || nextStatus === 'done'
            ? nextStatus
            : existing.status,
        priority:
          nextPriority === 'urgent' ||
          nextPriority === 'high' ||
          nextPriority === 'medium' ||
          nextPriority === 'low'
            ? nextPriority
            : existing.priority,
        due_date: args.due_date !== undefined ? asString(args.due_date) || null : existing.due_date,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'workspace_tasks', taskId, updated, {
        createdAt: existing.created_at,
        updatedAt: nowStr,
      });
      return updated;
    }

    case 'elephant_list_events': {
      let events = await listRecords<EventRecord>(d1, tenantId, 'events');
      const status = asString(args.status);
      const search = asString(args.search).toLowerCase();
      if (status) events = events.filter((ev) => ev.status === status);
      if (search) {
        events = events.filter(
          (ev) =>
            ev.name.toLowerCase().includes(search) ||
            ev.city.toLowerCase().includes(search) ||
            ev.country.toLowerCase().includes(search),
        );
      }
      const limit = clampLimit(args.limit, 25);
      return { total: events.length, items: events.slice(0, limit) };
    }

    case 'elephant_list_event_attendees': {
      let prospects = await listRecords<EventProspectRecord>(d1, tenantId, 'event_prospects');
      const eventId = asString(args.event_id);
      const status = asString(args.status);
      const signalTier = asString(args.signal_tier);
      if (eventId) prospects = prospects.filter((p) => p.event_id === eventId);
      if (status) prospects = prospects.filter((p) => p.status === status);
      if (signalTier) prospects = prospects.filter((p) => p.signal_tier === signalTier);
      const limit = clampLimit(args.limit, 30);
      return { total: prospects.length, items: prospects.slice(0, limit) };
    }

    case 'elephant_list_docs': {
      let docs = (await listRecords<MacroDoc>(d1, tenantId, 'workspace_docs')).filter(
        (doc) => !isForbiddenByOwnership(user, doc.owner_user_id),
      );
      const folder = asString(args.folder).toLowerCase();
      const search = asString(args.search).toLowerCase();
      if (folder) docs = docs.filter((doc) => doc.folder.toLowerCase() === folder);
      if (search) {
        docs = docs.filter(
          (doc) =>
            doc.title.toLowerCase().includes(search) ||
            doc.content_md.toLowerCase().includes(search),
        );
      }
      const limit = clampLimit(args.limit, 25);
      return { total: docs.length, items: docs.slice(0, limit) };
    }

    case 'elephant_create_doc': {
      const title = sanitizeCopy(asString(args.title));
      const contentMd = sanitizeCopy(asString(args.content_md));
      if (!title || !contentMd) throw new Error('title and content_md are required.');
      const tags = Array.isArray(args.tags)
        ? args.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        : [];
      const doc: MacroDoc = {
        id: newPrefixedId('doc'),
        tenant_id: tenantId,
        title,
        folder: sanitizeCopy(asString(args.folder)) || 'Deal Craft',
        tags,
        content_md: contentMd,
        mentions: [],
        author_name: actorName,
        author_email: user.email,
        owner_user_id: user.id,
        updated_by: actorName,
        pinned: false,
        created_at: nowStr,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'workspace_docs', doc.id, doc, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });
      await appendAudit(d1, {
        tenantId,
        action: 'macro.doc_created',
        actorId: user.email,
        principalKind: 'mcp_oauth',
        entityType: 'workspace_doc',
        entityId: doc.id,
        payload: { title: doc.title, folder: doc.folder },
        createdAt: nowStr,
      });
      return doc;
    }

    case 'elephant_post_message': {
      const bodyText = sanitizeCopy(asString(args.body));
      if (!bodyText) throw new Error('body is required.');
      const channels = await listRecords<MacroChannel>(d1, tenantId, 'channels');
      const requestedChannel = asString(args.channel_id);
      const channel =
        (requestedChannel
          ? channels.find((ch) => ch.id === requestedChannel || ch.slug === requestedChannel)
          : undefined) ?? channels[0];
      if (!channel) throw new Error('No workspace channel available.');
      const msg: MacroChannelMessage = {
        id: newPrefixedId('msg'),
        tenant_id: tenantId,
        channel_id: channel.id,
        parent_id: asString(args.parent_id) || null,
        author_id: user.id,
        author_name: actorName,
        author_email: user.email,
        author_role: 'founder',
        body: bodyText,
        mentions: [],
        reactions: [],
        attachments: [],
        converted_task_id: null,
        created_at: nowStr,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'channel_messages', msg.id, msg, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });
      await putRecord(
        d1,
        tenantId,
        'channels',
        channel.id,
        { ...channel, updated_at: nowStr },
        { createdAt: channel.created_at, updatedAt: nowStr },
      );
      await appendAudit(d1, {
        tenantId,
        action: 'macro.message_posted',
        actorId: user.email,
        principalKind: 'mcp_oauth',
        entityType: 'channel_message',
        entityId: msg.id,
        payload: { channel_id: channel.id },
        createdAt: nowStr,
      });
      return msg;
    }

    case 'elephant_draft_outreach': {
      // Strictly queues outreach as needs_approval; NEVER approves or dispatches.
      const recipient = asString(args.recipient).toLowerCase();
      const bodyText = sanitizeCopy(asString(args.body_text));
      if (!recipient || !bodyText) throw new Error('recipient and body_text are required.');
      const channel = asString(args.channel) || 'email';
      const subject = sanitizeCopy(asString(args.subject)) || 'Quick note from Rain';
      const bookingUrl = asString(args.booking_url) || `${origin}/book/founders-discovery`;

      const threats = scanTextForThreats('mcp-outreach-draft', `${subject}\n${bodyText}`);
      if (threats.length > 0) {
        throw new Error(`Draft blocked by Elephant Safety rule ${threats[0]!.rule_id}: ${threats[0]!.reason}`);
      }

      const humanizerReport = evaluateHumanizer({
        channel,
        subject,
        body: bodyText,
        bookingUrl,
        observationIds: [],
        requireBookingUrl: false,
        requireObservation: false,
      });

      const contactId = asString(args.contact_id) || newPrefixedId('ct');
      const campaignId = 'cmp_claude_mcp_outreach';
      const approvalHash = await computeApprovalHash({
        channel,
        recipientCanonical: recipient,
        subject,
        bodyText,
        bookingUrl,
        observationIds: [],
      });
      const scopeHash = await computeApprovalScopeHash({
        campaignId,
        contactId,
        channel,
        stepNumber: 1,
      });

      const msg: OutboxMessageRecord = {
        id: newPrefixedId('out'),
        tenant_id: tenantId,
        campaign_id: campaignId,
        contact_id: contactId,
        company_id: asString(args.company_id) || null,
        channel,
        step_number: 1,
        sender_account_id: 'default_sender',
        recipient_canonical: recipient,
        subject,
        body_text: bodyText,
        booking_url: bookingUrl,
        skill_pins_json: [],
        observation_ids_json: [],
        gate_report_json: humanizerReport,
        approval_hash: approvalHash,
        approval_scope_hash: scopeHash,
        status: 'needs_approval',
        is_real_send_fact: false,
        approved_by: null,
        approved_at: null,
        review_dwell_ms: null,
        scheduled_for: null,
        sent_at: null,
        provider_message_id: null,
        error_detail: null,
        created_at: nowStr,
      };

      await putRecord(d1, tenantId, 'outbox', msg.id, msg, { isSample: false, createdAt: nowStr });
      await appendAudit(d1, {
        tenantId,
        action: 'outbox.draft_created',
        actorId: user.email,
        principalKind: 'mcp_oauth',
        entityType: 'outbox_message',
        entityId: msg.id,
        payload: { channel, status: 'needs_approval', approval_hash: approvalHash },
        createdAt: nowStr,
      });
      return {
        message: msg,
        humanizer_report: humanizerReport,
        approval_required: true,
      };
    }

    case 'elephant_list_videos': {
      const limit = clampLimit(args.limit, 20, 50);
      const page = await videos.listPublished(deps.db, { scope: { kind: 'library' }, limit });
      const cards = await library.cardsFor(deps.db, page.items);
      return { total: cards.length, items: cards };
    }

    case 'elephant_generate_and_export_video': {
      const prompt = asString(args.prompt);
      if (!prompt) throw new Error('prompt is required.');
      const { storyboard, engine } = await generateClaudeStoryboard({
        deps,
        user,
        tenantId,
        prompt,
        title: asString(args.title) || undefined,
        customerName: asString(args.customer_name) || undefined,
        dealId: asString(args.deal_id) || undefined,
        eventId: asString(args.event_id) || undefined,
        theme: args.theme ? normalizeTheme(args.theme) : undefined,
        aspectRatio: args.aspect_ratio ? normalizeAspectRatio(args.aspect_ratio) : undefined,
      });
      const published = await publishVideoToElephantStorage({
        deps,
        user,
        tenantId,
        storyboard,
        createScreeningForEmail: asString(args.create_screening_for_email) || undefined,
        origin,
      });
      return { ...published, engine };
    }

    case 'elephant_upload_video_to_storage': {
      const title = asString(args.title);
      const videoBase64 = asString(args.video_base64);
      if (!title || !videoBase64) throw new Error('title and video_base64 are required.');
      const contentTypeRaw = asString(args.video_content_type).toLowerCase();
      const directContentType: 'video/webm' | 'video/mp4' =
        contentTypeRaw === 'video/mp4' ? 'video/mp4' : 'video/webm';
      const directMediaBytes = decodeBase64ToBytes(videoBase64);
      if (directMediaBytes.byteLength === 0) throw new Error('video_base64 decoded to 0 bytes.');
      if (directMediaBytes.byteLength > MAX_DIRECT_VIDEO_BYTES) {
        throw new Error(`Uploaded video exceeds ${MAX_DIRECT_VIDEO_BYTES} byte limit.`);
      }

      const posterBase64 = asString(args.poster_base64);
      const posterBytes = posterBase64 ? decodeBase64ToBytes(posterBase64) : undefined;
      const posterCtRaw = asString(args.poster_content_type).toLowerCase();
      const posterContentType: 'image/jpeg' | 'image/png' | 'image/svg+xml' | undefined =
        posterCtRaw === 'image/png'
          ? 'image/png'
          : posterCtRaw === 'image/svg+xml'
            ? 'image/svg+xml'
            : posterBytes
              ? 'image/jpeg'
              : undefined;

      const storyboard = normalizeStoryboardInput(
        {
          title,
          description: asString(args.description) || `Uploaded direct video: ${title}`,
          customerName: asString(args.customer_name) || undefined,
          theme: normalizeTheme(args.theme),
          aspectRatio: normalizeAspectRatio(args.aspect_ratio),
          generatedBy: 'claude-mcp-direct-upload',
          prompt: asString(args.description) || title,
        },
        title,
      );

      return publishVideoToElephantStorage({
        deps,
        user,
        tenantId,
        storyboard,
        directMediaBytes,
        directContentType,
        posterBytes,
        posterContentType,
        createScreeningForEmail: asString(args.create_screening_for_email) || undefined,
        origin,
      });
    }

    case 'elephant_create_screening': {
      const rawVideoIds = Array.isArray(args.video_ids)
        ? args.video_ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : [];
      const rawRecipients = Array.isArray(args.recipients)
        ? args.recipients
            .filter((r): r is string => typeof r === 'string' && EMAIL_RE.test(r.trim()))
            .map((r) => r.trim().toLowerCase())
        : [];
      if (rawVideoIds.length === 0) throw new Error('At least one published video_id is required.');
      if (rawRecipients.length === 0) throw new Error('At least one valid recipient email is required.');

      const foundVideos = await shares.videosById(deps.db, rawVideoIds);
      const publishedMap = new Map(
        foundVideos.filter((v) => v.status === 'published').map((v) => [v.id, v]),
      );
      const missing = rawVideoIds.filter((id) => !publishedMap.has(id));
      if (missing.length > 0) {
        throw new Error(`Only published videos can be shared. Unavailable: ${missing.join(', ')}`);
      }

      const expiryDays =
        typeof args.expiry_days === 'number' && Number.isFinite(args.expiry_days)
          ? Math.max(1, Math.min(365, Math.round(args.expiry_days)))
          : 30;
      const expiresAt = nowMs + expiryDays * DAY_MS;
      const title =
        sanitizeCopy(asString(args.title)) ||
        publishedMap.get(rawVideoIds[0]!)?.title ||
        'Rain Executive Screening';
      const message = sanitizeCopy(asString(args.message)) || null;

      const { token, tokenHash } = await newShareToken();
      const shareId = await shares.createScreening(deps.db, {
        tokenHash,
        tokenEnc: await encryptShareToken(deps.config.secrets.shareLinkKey, token),
        createdBy: user.id,
        title,
        message,
        expiresAt,
        watermark: true,
        namedAckAt: nowMs,
        domainLock: null,
        accessMode: 'email',
        createdAt: nowMs,
        videoIds: [...new Set(rawVideoIds)],
        recipients: [...new Set(rawRecipients)],
        audits: [
          {
            actorType: 'user',
            actorId: user.id,
            action: 'share.create',
            targetType: 'share',
            targetId: '',
            metadata: {
              source: 'claude_mcp',
              videoCount: rawVideoIds.length,
              recipientCount: rawRecipients.length,
            },
            at: nowMs,
          },
        ],
      });

      return {
        shareId,
        url: `${origin.replace(/\/+$/, '')}/s/${token}`,
        title,
        videoIds: [...new Set(rawVideoIds)],
        recipients: [...new Set(rawRecipients)],
        expiresAt: nowIso(expiresAt),
      };
    }

    case 'elephant_list_landings': {
      let landings = (await listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings')).filter(
        (l) => !isForbiddenByOwnership(user, l.owner_user_id),
      );
      const status = asString(args.status);
      if (status) landings = landings.filter((l) => l.status === status);
      const limit = clampLimit(args.limit, 25);
      return {
        total: landings.length,
        items: landings.slice(0, limit).map((l) => ({
          id: l.id,
          slug: l.slug,
          title: l.title,
          target_company: l.target_company,
          status: l.status,
          theme: l.theme,
          views_count: l.views_count,
          leads_count: l.leads_count,
          updated_at: l.updated_at,
        })),
      };
    }

    case 'elephant_run_workflow': {
      const ruleId = asString(args.rule_id);
      const dryRun = Boolean(args.dry_run);
      const sweepAll = Boolean(args.sweep_all) || !ruleId;
      if (sweepAll) {
        return sweepAllSlaWorkflows(d1, tenantId, {
          dryRun,
          actor: user.email,
          nowMs,
          appOrigin: origin,
        });
      }
      const res = await executeWorkflowRule(d1, tenantId, ruleId, {
        dryRun,
        actor: user.email,
        nowMs,
        appOrigin: origin,
      });
      if (!res.ok) throw new Error(res.error);
      return { rule: res.rule, run: res.run };
    }

    case 'elephant_list_cycles_and_intake': {
      const includeBurndown = args.include_burndown !== false;
      const intakeStatus = asString(args.intake_status) || null;
      return listPlaneCyclesAndIntakeSummary(d1, tenantId, nowMs, {
        user,
        includeBurndown,
        intakeStatus,
      });
    }

    case 'elephant_run_linkedin_skill': {
      const skillId = asString(args.skill_id);
      if (!skillId) throw new Error('skill_id is required.');
      const rawGoal = asString(args.goal);
      const goal: LinkedinHookGoal | undefined =
        rawGoal === 'comments' ||
        rawGoal === 'reposts' ||
        rawGoal === 'likes' ||
        rawGoal === 'saves'
          ? rawGoal
          : undefined;

      const res = await runLinkedinSkill(
        d1,
        tenantId,
        {
          skill_id: skillId,
          topic: asString(args.topic) || undefined,
          source_text: asString(args.source_text) || undefined,
          hook_formula_id: asString(args.hook_formula_id) || undefined,
          goal,
          audience: asString(args.audience) || undefined,
          queue_for_approval: Boolean(args.queue_for_approval),
        },
        {
          user,
          nowMs,
          appOrigin: origin,
        },
      );
      if (!res.ok) throw new Error(res.error);
      return res.data;
    }

    default:
      throw new Error(`Unknown Elephant MCP tool: ${toolName}`);
  }
}

// ============================================================================
// MCP Streamable HTTP JSON-RPC 2.0 Handler
// ============================================================================

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface HandleMcpJsonRpcInput {
  deps: AppDeps;
  tenantId: string;
  user: StaffUser;
  tokenId: string;
  origin: string;
  payload: unknown;
}

export interface HandleMcpJsonRpcResult {
  status: 200 | 202;
  body: unknown;
}

const MCP_RESOURCES = [
  {
    uri: 'elephant://workspace/overview',
    name: 'Elephant Workspace Overview',
    description: 'Live summary of CRM deals, contacts, tasks, docs, events, and published videos.',
    mimeType: 'application/json',
  },
  {
    uri: 'elephant://crm/deals',
    name: 'Elephant Active Deals',
    description: 'Live Contacts & Deals pipeline records.',
    mimeType: 'application/json',
  },
  {
    uri: 'elephant://videos/library',
    name: 'Elephant Published Video Library',
    description: 'Published customer proof videos and Claude Studio exports.',
    mimeType: 'application/json',
  },
  {
    uri: 'elephant://events/upcoming',
    name: 'Elephant Field Events',
    description: 'Tracked conferences, dinners, and target attendee intelligence.',
    mimeType: 'application/json',
  },
] as const;

const MCP_PROMPTS = [
  {
    name: 'elephant_deal_briefing_video',
    description: 'Generate and publish a Rain customer briefing video grounded in an active Elephant deal.',
    arguments: [
      { name: 'customer_name', description: 'Target customer name', required: true },
      { name: 'goal', description: 'Primary commercial outcome for the briefing', required: false },
    ],
  },
  {
    name: 'elephant_event_outreach_plan',
    description: 'Inspect upcoming field event attendees and draft human-gated outreach.',
    arguments: [{ name: 'event_name', description: 'Event name or city', required: false }],
  },
  {
    name: 'elephant_pipeline_review',
    description: 'Review active deals, identify priority closing actions, and create follow-up tasks.',
    arguments: [],
  },
] as const;

async function handleSingleRpcMessage(
  input: HandleMcpJsonRpcInput,
  msg: JsonRpcRequest,
): Promise<Record<string, unknown> | null> {
  const { deps, tenantId, user, tokenId, origin } = input;
  const id = msg.id;
  const isNotification = id === undefined;

  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return {
      jsonrpc: '2.0',
      id: id ?? null,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request.' },
    };
  }

  const method = msg.method;
  const params =
    msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params)
      ? (msg.params as Record<string, unknown>)
      : {};

  if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
    return null;
  }

  if (method === 'initialize') {
    const requestedVersion =
      typeof params.protocolVersion === 'string' ? params.protocolVersion.trim() : '';
    const negotiated = (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requestedVersion)
      ? requestedVersion
      : MCP_PROTOCOL_VERSIONS[0];
    return {
      jsonrpc: '2.0',
      id: id ?? null,
      result: {
        protocolVersion: negotiated,
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false },
          prompts: { listChanged: false },
        },
        serverInfo: {
          name: 'elephant-mcp',
          version: '1.0.0',
        },
        instructions:
          'Connected to Elephant by Rain. All outreach drafts stay in needs_approval until a human approves them.',
      },
    };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id: id ?? null, result: {} };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id: id ?? null,
      result: { tools: MCP_TOOL_DEFINITIONS },
    };
  }

  if (method === 'tools/call') {
    const toolName = asString(params.name);
    const toolArgs =
      params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {};
    if (!toolName) {
      return {
        jsonrpc: '2.0',
        id: id ?? null,
        error: { code: -32602, message: 'Missing tool name.' },
      };
    }

    const d1 = await ensureClaudeWorkspace(deps, tenantId);
    const startedMs = Date.now();
    const nowStr = nowIso(deps.clock.now());
    try {
      const output = await executeMcpTool({
        deps,
        d1,
        tenantId,
        user,
        origin,
        toolName,
        args: toolArgs,
      });
      const durationMs = Math.max(0, Date.now() - startedMs);
      await recordMcpToolLog(d1, tenantId, {
        id: newPrefixedId('mlog'),
        tool_name: toolName,
        user_id: user.id,
        user_email: user.email,
        token_id: tokenId,
        status: 'ok',
        duration_ms: durationMs,
        summary: `Executed ${toolName} successfully`,
        created_at: nowStr,
      });
      await appendAudit(d1, {
        tenantId,
        action: `claude.mcp.tool.${toolName}`,
        actorId: user.email,
        principalKind: 'mcp_oauth',
        entityType: 'mcp_tool',
        entityId: toolName,
        payload: { token_id: tokenId, status: 'ok', duration_ms: durationMs },
        createdAt: nowStr,
      });
      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
          structuredContent: output,
          isError: false,
        },
      };
    } catch (err) {
      const durationMs = Math.max(0, Date.now() - startedMs);
      const errMessage = err instanceof Error ? err.message : 'Tool execution failed.';
      await recordMcpToolLog(d1, tenantId, {
        id: newPrefixedId('mlog'),
        tool_name: toolName,
        user_id: user.id,
        user_email: user.email,
        token_id: tokenId,
        status: 'error',
        duration_ms: durationMs,
        summary: errMessage.slice(0, 180),
        created_at: nowStr,
      });
      await appendAudit(d1, {
        tenantId,
        action: `claude.mcp.tool.${toolName}`,
        actorId: user.email,
        principalKind: 'mcp_oauth',
        entityType: 'mcp_tool',
        entityId: toolName,
        payload: { token_id: tokenId, status: 'error', duration_ms: durationMs },
        createdAt: nowStr,
      });
      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          content: [{ type: 'text', text: errMessage }],
          isError: true,
        },
      };
    }
  }

  if (method === 'resources/list') {
    return {
      jsonrpc: '2.0',
      id: id ?? null,
      result: { resources: MCP_RESOURCES },
    };
  }

  if (method === 'resources/read') {
    const uri = asString(params.uri);
    const d1 = await ensureClaudeWorkspace(deps, tenantId);
    let data: unknown;
    if (uri === 'elephant://workspace/overview') {
      data = await executeMcpTool({
        deps,
        d1,
        tenantId,
        user,
        origin,
        toolName: 'elephant_workspace_overview',
        args: {},
      });
    } else if (uri === 'elephant://crm/deals') {
      data = await executeMcpTool({
        deps,
        d1,
        tenantId,
        user,
        origin,
        toolName: 'elephant_list_deals',
        args: { limit: 50 },
      });
    } else if (uri === 'elephant://videos/library') {
      data = await executeMcpTool({
        deps,
        d1,
        tenantId,
        user,
        origin,
        toolName: 'elephant_list_videos',
        args: { limit: 30 },
      });
    } else if (uri === 'elephant://events/upcoming') {
      data = await executeMcpTool({
        deps,
        d1,
        tenantId,
        user,
        origin,
        toolName: 'elephant_list_events',
        args: { limit: 30 },
      });
    } else {
      return {
        jsonrpc: '2.0',
        id: id ?? null,
        error: { code: -32002, message: `Resource not found: ${uri}` },
      };
    }

    return {
      jsonrpc: '2.0',
      id: id ?? null,
      result: {
        contents: [
          {
            uri,
            mimeType: 'application/json',
            text: JSON.stringify(data, null, 2),
          },
        ],
      },
    };
  }

  if (method === 'prompts/list') {
    return {
      jsonrpc: '2.0',
      id: id ?? null,
      result: { prompts: MCP_PROMPTS },
    };
  }

  if (method === 'prompts/get') {
    const name = asString(params.name);
    const promptArgs =
      params.arguments && typeof params.arguments === 'object'
        ? (params.arguments as Record<string, unknown>)
        : {};
    if (name === 'elephant_deal_briefing_video') {
      const customer = asString(promptArgs.customer_name) || 'our top active prospect';
      const goal = asString(promptArgs.goal) || 'accelerate security signoff and pilot launch';
      return {
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          description: 'Generate and publish a Rain customer briefing video grounded in live CRM data.',
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: `Look up ${customer} in Elephant deals using elephant_list_deals, then call elephant_generate_and_export_video to create a crisp 4-scene Rain briefing video focused on ${goal}.`,
              },
            },
          ],
        },
      };
    }
    if (name === 'elephant_event_outreach_plan') {
      const eventName = asString(promptArgs.event_name) || 'the next upcoming event';
      return {
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          description: 'Review event attendees and draft human-gated outreach.',
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: `List events via elephant_list_events, inspect attendees for ${eventName} with elephant_list_event_attendees, and queue concise drafts with elephant_draft_outreach for human approval.`,
              },
            },
          ],
        },
      };
    }
    if (name === 'elephant_pipeline_review') {
      return {
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          description: 'Summarize active pipeline and create priority follow-up tasks.',
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: 'Call elephant_workspace_overview and elephant_list_deals, identify the top 3 closing actions, and create tasks via elephant_create_task.',
              },
            },
          ],
        },
      };
    }
    return {
      jsonrpc: '2.0',
      id: id ?? null,
      error: { code: -32602, message: `Prompt not found: ${name}` },
    };
  }

  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

export async function handleMcpJsonRpc(
  input: HandleMcpJsonRpcInput,
): Promise<HandleMcpJsonRpcResult> {
  if (Array.isArray(input.payload)) {
    if (input.payload.length === 0) {
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Empty JSON-RPC batch is invalid.' },
        },
      };
    }
    const responses: Record<string, unknown>[] = [];
    for (const item of input.payload) {
      const res = await handleSingleRpcMessage(input, item as JsonRpcRequest);
      if (res !== null) responses.push(res);
    }
    if (responses.length === 0) return { status: 202, body: null };
    return { status: 200, body: responses };
  }

  const single = await handleSingleRpcMessage(input, input.payload as JsonRpcRequest);
  if (single === null) return { status: 202, body: null };
  return { status: 200, body: single };
}

function toolUiCategory(toolName: string): string {
  if (toolName.includes('video') || toolName.includes('screening')) return 'Videos & Screenings';
  if (toolName.includes('deal') || toolName.includes('contact')) return 'CRM & Pipeline';
  if (toolName.includes('event')) return 'Field Events';
  if (toolName.includes('outreach') || toolName.includes('linkedin')) return 'Governed Outreach';
  if (toolName.includes('workflow')) return 'Revenue Workflows';
  if (toolName.includes('cycles')) return 'Delivery & Triage';
  if (toolName.includes('landing')) return 'Landing Pages';
  return 'Workspace';
}

function toolExamplePrompt(toolName: string): string {
  switch (toolName) {
    case 'elephant_workspace_overview':
      return 'Give me an Elephant morning brief across live deals, open tasks, and published videos.';
    case 'elephant_generate_and_export_video':
      return 'Generate a Rain Forest executive proof video for Northwind Cloud and publish it to Elephant Videos.';
    case 'elephant_upload_video_to_storage':
      return 'Upload my rendered MP4 reel directly to Elephant Storage for the Qonto evaluation.';
    case 'elephant_draft_outreach':
      return 'Draft a concise follow-up email for Clara at Northwind Cloud and queue it for founder approval.';
    case 'elephant_create_screening':
      return 'Create a buyer screening link for our newest Northwind proof video addressed to clara@northwind.example.';
    case 'elephant_run_workflow':
      return 'Run a dry-run SLA sweep across all enabled Elephant revenue workflows and highlight matched deals.';
    case 'elephant_list_cycles_and_intake':
      return 'Show our active sprint cycle burndown, module progress, and pending intake items to triage.';
    case 'elephant_run_linkedin_skill':
      return 'Use rain.linkedin.post-writer with formula F7 to draft a 1,100-char LinkedIn post and queue it for approval.';
    default:
      return `Use ${toolName} with my live Elephant workspace records.`;
  }
}

export async function getClaudeStatus(
  deps: AppDeps,
  tenantId: string,
  user: StaffUser,
  origin: string,
): Promise<Record<string, unknown>> {
  const d1 = extractD1Client(deps.db);
  await ensureSchema(d1);
  const cleanOrigin = origin.replace(/\/+$/, '');
  const mcpUrl = `${cleanOrigin}/mcp`;
  const oauthDiscoveryUrl = `${cleanOrigin}/.well-known/oauth-authorization-server`;

  const [anthropic, tokens, clients, logs, publishedVideos] = await Promise.all([
    getClaudeConfigSummary(d1, tenantId, user),
    listUserMcpTokens(d1, tenantId, user),
    listClaudeRecords<OAuthClientRecord>(d1, tenantId, 'oauth_clients'),
    listClaudeRecords<ClaudeMcpLogEntry>(d1, tenantId, 'claude_mcp_logs'),
    videos.listPublished(deps.db, { scope: { kind: 'library' }, limit: 50 }),
  ]);

  const userLogs = logs
    .filter((log) => user.role === 'admin' || log.user_id === user.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 25);

  const activeTokens = tokens.filter((t) => t.revoked_at === null).length;

  return {
    ok: true,
    mcpUrl,
    mcp_url: mcpUrl,
    oauthDiscoveryUrl,
    oauth_metadata_url: oauthDiscoveryUrl,
    protected_resource_url: `${cleanOrigin}/.well-known/oauth-protected-resource`,
    claudeConnectorsUrl: 'https://claude.ai/settings/connectors',
    claudeCodeCommand: `claude mcp add --transport http elephant ${mcpUrl}`,
    protocol_versions: [...MCP_PROTOCOL_VERSIONS],
    scopes: [...MCP_SCOPES],
    anthropic,
    apiKey: {
      configured: anthropic.configured,
      maskedKey: anthropic.key_preview,
      model: anthropic.model,
      updatedAt: anthropic.updated_at,
    },
    tokens,
    oauth_clients_count: clients.length,
    tool_count: MCP_TOOL_DEFINITIONS.length,
    tools: MCP_TOOL_DEFINITIONS.map((t) => ({
      name: t.name,
      category: toolUiCategory(t.name),
      description: t.description,
      examplePrompt: toolExamplePrompt(t.name),
    })),
    recent_logs: userLogs,
    recentActivity: userLogs.map((log) => ({
      id: log.id,
      tool: log.tool_name,
      actorEmail: log.user_email,
      status: log.status,
      latencyMs: log.duration_ms,
      summary: log.summary,
      createdAt: log.created_at,
    })),
    stats: {
      activeTokens,
      totalToolCalls: userLogs.length,
      studioVideosCount: publishedVideos.items.length,
      engineMode: anthropic.configured ? 'claude_api' : 'workers_ai',
    },
  };
}
