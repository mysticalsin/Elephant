import '../zod-jitless.js';
import { z } from 'zod';
import { IdSchema as Ulid } from './common.js';

export const CreateCrmConnectionBody = z.object({
  provider: z.enum(['salesforce', 'hubspot', 'attio', 'pipedrive', 'twenty']),
  name: z.string().trim().min(2).max(120),
  instanceUrl: z.string().trim().max(300).optional().default(''),
  autoCreateRoomStages: z.array(z.string().trim().min(1).max(60)).max(10).optional().default(['Discovery', 'Proposal']),
  fieldMappings: z.record(z.string(), z.string()).optional().default({}),
});

export const SyncCrmDealBody = z.object({
  connectionId: Ulid,
  externalDealId: z.string().trim().min(1).max(120),
  accountName: z.string().trim().min(1).max(120),
  accountDomain: z.string().trim().max(120).optional().default(''),
  stage: z.string().trim().min(1).max(60),
  amountUsd: z.number().int().min(0).max(1_000_000_000).optional().default(0),
});

export const CreateAlertRuleBody = z.object({
  name: z.string().trim().min(2).max(120),
  channel: z.enum(['slack', 'teams', 'email', 'webhook']),
  destination: z.string().trim().min(3).max(400),
  triggerKind: z.enum([
    'buying_committee_spike',
    'deal_heat_threshold',
    'nda_signed',
    'installer_download',
    'cfo_brief_export',
    'access_renewal',
  ]),
  minHeatScore: z.number().int().min(0).max(100).optional().default(60),
});

export const CreateDealOutcomeBody = z.object({
  accountName: z.string().trim().min(1).max(120),
  accountDomain: z.string().trim().max(120).optional().default(''),
  status: z.enum(['open', 'won', 'lost']).optional().default('open'),
  amountUsd: z.number().int().min(0).max(1_000_000_000),
  cycleDays: z.number().int().min(1).max(1000).optional().default(30),
  videoIds: z.array(Ulid).max(20).optional().default([]),
  documentIds: z.array(Ulid).max(20).optional().default([]),
  dealRoomId: Ulid.optional(),
  landingId: Ulid.optional(),
});

export const RequestAccessRenewalBody = z.object({
  targetKind: z.enum(['screening', 'document', 'deal_room']),
  targetId: z.string().trim().min(1).max(80),
  requesterEmail: z.string().trim().email().max(254),
  requesterName: z.string().trim().max(120).optional().default(''),
  note: z.string().trim().max(500).optional().default(''),
});

export const ReviewAccessRenewalBody = z.object({
  decision: z.enum(['approved', 'denied']),
  extendDays: z.number().int().min(1).max(365).optional().default(14),
});
