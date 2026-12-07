import '../zod-jitless.js';
import { z } from 'zod';
import { IdSchema as Ulid } from './common.js';

export const CreateTenantBody = z.object({
  name: z.string().trim().min(2).max(120),
  plan: z.enum(['free', 'growth', 'enterprise']).optional().default('growth'),
  primaryDomain: z.string().trim().max(180).optional().default(''),
  accentColor: z.string().trim().max(32).optional().default('#2B0058'),
});

export const AddTenantDomainBody = z.object({
  tenantId: Ulid,
  hostname: z.string().trim().min(4).max(180),
});

export const CreatePlatformWebhookBody = z.object({
  name: z.string().trim().min(2).max(120),
  targetUrl: z.string().trim().url().max(400),
  events: z.array(z.string().trim().min(2).max(80)).min(1).max(30),
});

export const RunFileScanBody = z.object({
  documentId: Ulid.optional(),
  filename: z.string().trim().min(1).max(200),
  sampleContentBase64: z.string().max(100_000).optional().default(''),
});

export const UpdateTenantPlanBody = z.object({
  tenantId: Ulid,
  tier: z.enum(['free', 'growth', 'enterprise']),
  seatLimit: z.number().int().min(1).max(100_000),
  storageGbLimit: z.number().int().min(1).max(1_000_000),
  roomsLimit: z.number().int().min(1).max(100_000),
});

export const CreateLifecyclePolicyBody = z.object({
  name: z.string().trim().min(2).max(120),
  targetKind: z.enum(['documents', 'deal_rooms', 'videos']),
  archiveAfterDays: z.number().int().min(1).max(3650),
  deleteAfterDays: z.number().int().min(1).max(3650),
});

export const CreateStudioTemplateBody = z.object({
  name: z.string().trim().min(2).max(140),
  category: z.enum(['enterprise_rfp', 'saas_trial', 'executive_qbr', 'abm_microsite']),
  description: z.string().trim().max(600).optional().default(''),
  blocks: z.array(z.record(z.string(), z.unknown())).min(1).max(50),
});

export const CreateStudioCommentBody = z.object({
  targetKind: z.string().trim().min(2).max(40).optional().default('deal_room'),
  targetId: z.string().trim().min(1).max(80),
  blockId: z.string().trim().min(1).max(80).optional().default('hero'),
  body: z.string().trim().min(1).max(2000),
});

export const CreateStudioVersionBody = z.object({
  targetKind: z.string().trim().min(2).max(40).optional().default('deal_room'),
  targetId: z.string().trim().min(1).max(80),
  summary: z.string().trim().min(2).max(200),
  snapshot: z.record(z.string(), z.unknown()),
});

export const McpJsonRpcBody = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string().trim().min(1).max(80),
  params: z.record(z.string(), z.unknown()).optional(),
});
