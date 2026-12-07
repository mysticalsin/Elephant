import '../zod-jitless.js';
import { z } from 'zod';
import { IdSchema as Ulid } from './common.js';

export const GtmChannel = z.enum([
  'abm',
  'outbound',
  'inbound',
  'events',
  'partner',
  'social',
  'paid',
]);

export const GtmCampaignStatus = z.enum(['draft', 'active', 'paused', 'archived']);

export const GtmCampaignEventType = z.enum([
  'click',
  'impression',
  'otp_verified',
  'watched_50',
  'download',
  'conversion',
]);

export const CreateGtmCampaignBody = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional().default(''),
  channel: GtmChannel.optional().default('abm'),
  status: GtmCampaignStatus.optional().default('active'),
  utmSource: z.string().trim().min(1).max(60).optional().default('elephant'),
  utmMedium: z.string().trim().min(1).max(60).optional().default('campaign'),
  utmCampaign: z.string().trim().max(80).optional(),
  shortCode: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{1,40}$/)
    .optional(),
  targetUrl: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine(
      (val) => val.startsWith('/') || /^https?:\/\//i.test(val),
      'Target URL must be a relative path or http(s) URL',
    ),
  goalConversions: z.number().int().min(1).max(100_000).optional().default(25),
});

export const UpdateGtmCampaignBody = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(500).optional(),
    status: GtmCampaignStatus.optional(),
    targetUrl: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .refine((val) => val.startsWith('/') || /^https?:\/\//i.test(val))
      .optional(),
    goalConversions: z.number().int().min(1).max(100_000).optional(),
  })
  .strict();

export const RecordCampaignEventBody = z.object({
  eventType: GtmCampaignEventType,
  visitorDomain: z.string().trim().max(120).optional(),
  utmContent: z.string().trim().max(120).optional(),
  utmTerm: z.string().trim().max(120).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const AbmAccountItemSchema = z.object({
  companyName: z.string().trim().min(1).max(120),
  domain: z.string().trim().max(120).optional().default(''),
  industry: z.string().trim().max(80).optional().default(''),
  persona: z.string().trim().max(80).optional().default(''),
  painPoint: z.string().trim().max(200).optional().default(''),
});

export const CreateAbmBatchBody = z
  .object({
    name: z.string().trim().min(2).max(120),
    campaignId: Ulid.optional(),
    customer: z.enum(['amaris', 'mantu']).optional().default('mantu'),
    archetype: z.string().trim().min(2).max(60).optional().default('cinematic-screening'),
    anonymized: z.boolean().optional().default(false),
    csv: z.string().max(50_000).optional(),
    accounts: z.array(AbmAccountItemSchema).max(100).optional(),
  })
  .refine(
    (data) => Boolean((data.csv && data.csv.trim().length > 0) || (data.accounts && data.accounts.length > 0)),
    'Provide either csv text or an accounts list',
  );

export const ExperimentVariantInput = z.object({
  variantKey: z
    .string()
    .trim()
    .regex(/^[a-z0-9_-]{1,32}$/),
  label: z.string().trim().min(1).max(80),
  weight: z.number().int().min(1).max(100).optional().default(50),
  config: z
    .object({
      headline: z.string().trim().max(160).optional(),
      subheadline: z.string().trim().max(300).optional(),
      ctaLabel: z.string().trim().max(80).optional(),
      featuredVideoId: Ulid.optional(),
    })
    .passthrough()
    .optional()
    .default({}),
});

export const CreateExperimentBody = z.object({
  name: z.string().trim().min(2).max(120),
  campaignId: Ulid.optional(),
  surface: z.enum(['landing', 'lead_magnet', 'battlecard', 'cta']).optional().default('landing'),
  allocationMode: z.enum(['ab_even', 'bandit_ucb1']).optional().default('bandit_ucb1'),
  variants: z.array(ExperimentVariantInput).min(2).max(6),
});

export const UpdateExperimentBody = z
  .object({
    status: z.enum(['draft', 'running', 'completed']).optional(),
    allocationMode: z.enum(['ab_even', 'bandit_ucb1']).optional(),
    winnerVariantId: Ulid.nullable().optional(),
  })
  .strict();

export const CreateLeadMagnetBody = z.object({
  title: z.string().trim().min(2).max(120),
  headline: z.string().trim().min(4).max(180),
  description: z.string().trim().max(1000).optional().default(''),
  campaignId: Ulid.optional(),
  documentShareId: Ulid.optional(),
  videoId: Ulid.optional(),
  requireCorporateEmail: z.boolean().optional().default(true),
  status: z.enum(['draft', 'published', 'archived']).optional().default('published'),
});

export const RequestLeadMagnetOtpBody = z.object({
  email: z.string().trim().email().max(254),
  utmSource: z.string().trim().max(80).optional(),
  utmCampaign: z.string().trim().max(80).optional(),
});

export const VerifyLeadMagnetOtpBody = z.object({
  email: z.string().trim().email().max(254),
  code: z.string().trim().regex(/^\d{6}$/),
});

export const CreateWidgetBody = z.object({
  name: z.string().trim().min(2).max(100),
  kind: z
    .enum(['proof_carousel', 'chapter_spotlight', 'roi_calculator', 'case_study_badge'])
    .optional()
    .default('proof_carousel'),
  theme: z.enum(['light', 'dark', 'auto']).optional().default('auto'),
  accentColor: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .default('#6366f1'),
  videoIds: z.array(Ulid).max(12).optional().default([]),
  allowedOrigins: z.array(z.string().trim().max(200)).max(20).optional().default([]),
});

export const BattlecardDifferentiatorSchema = z.object({
  dimension: z.string().trim().min(1).max(100),
  ours: z.string().trim().min(1).max(300),
  theirs: z.string().trim().min(1).max(300),
  proofQuote: z.string().trim().max(400).optional(),
  videoId: Ulid.optional(),
  timestampSeconds: z.number().int().min(0).max(86_400).optional(),
});

export const BattlecardObjectionSchema = z.object({
  objection: z.string().trim().min(2).max(240),
  response: z.string().trim().min(2).max(600),
  factId: Ulid.optional(),
  videoId: Ulid.optional(),
  timestampSeconds: z.number().int().min(0).max(86_400).optional(),
});

export const CreateBattlecardBody = z.object({
  competitorName: z.string().trim().min(2).max(100),
  title: z.string().trim().min(2).max(160),
  summary: z.string().trim().max(1000).optional().default(''),
  visibility: z.enum(['internal', 'public']).optional().default('public'),
  differentiators: z.array(BattlecardDifferentiatorSchema).max(20).optional().default([]),
  objections: z.array(BattlecardObjectionSchema).max(20).optional().default([]),
  videoIds: z.array(Ulid).max(10).optional().default([]),
  factIds: z.array(Ulid).max(12).optional().default([]),
});

export const UpdateBattlecardBody = CreateBattlecardBody.partial();
