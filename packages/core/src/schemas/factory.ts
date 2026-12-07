import '../zod-jitless.js';
import { z } from 'zod';
import { IdSchema as Ulid } from './common.js';

export const CreateClipBody = z.object({
  videoId: Ulid.optional(),
  title: z.string().trim().min(2).max(160),
  aspectRatio: z.enum(['9:16', '1:1', '16:9']).optional().default('9:16'),
  startMs: z.number().int().min(0).max(86_400_000).optional().default(0),
  endMs: z.number().int().min(1000).max(86_400_000).optional().default(30_000),
  customerName: z.string().trim().max(120).optional(),
  transcriptText: z.string().trim().max(10_000).optional().default(''),
});

export const CreatePressKitBody = z.object({
  title: z.string().trim().min(2).max(160),
  customerName: z.string().trim().min(2).max(120),
  industry: z.string().trim().max(80).optional().default('Enterprise'),
  challenge: z.string().trim().min(5).max(1200),
  solution: z.string().trim().min(5).max(1200),
  metrics: z.array(z.string().trim().min(2).max(160)).max(10).optional().default([]),
  quote: z.string().trim().min(5).max(800),
  sourceVideoIds: z.array(Ulid).max(10).optional().default([]),
});

export const CreateProofClaimBody = z.object({
  claimText: z.string().trim().min(3).max(500),
  metricKey: z.string().trim().min(2).max(80),
  metricValue: z.string().trim().min(1).max(80),
  metricUnit: z.string().trim().max(32).optional().default(''),
  sourceKind: z.enum(['video', 'fact', 'knowledge', 'call']).optional().default('fact'),
  sourceId: z.string().trim().max(80).optional().default(''),
  sourceLocator: z.string().trim().max(120).optional().default(''),
  linkTargets: z
    .array(
      z.object({
        targetKind: z.enum(['deal_room', 'landing', 'battlecard', 'press_kit', 'rfp_row']),
        targetId: z.string().trim().min(1).max(80),
      }),
    )
    .max(20)
    .optional()
    .default([]),
});

export const LocalizeAssetBody = z.object({
  sourceKind: z.enum(['video', 'deal_room', 'press_kit']),
  sourceId: z.string().trim().min(1).max(80),
  locale: z.enum(['en', 'fr', 'de', 'es', 'ja']),
  title: z.string().trim().min(2).max(200),
  summary: z.string().trim().max(2000).optional().default(''),
});

export const CreateRedactionTrackBody = z.object({
  videoId: Ulid.optional(),
  title: z.string().trim().min(2).max(160),
  detections: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(200),
        source: z.enum(['speech', 'screen']),
        startMs: z.number().int().min(0),
        endMs: z.number().int().min(0).optional(),
        reason: z.enum(['pii', 'logo', 'secret', 'customer_name']).optional(),
      }),
    )
    .min(1)
    .max(200),
});

export const SolveRfpBody = z.object({
  title: z.string().trim().min(2).max(160),
  accountName: z.string().trim().min(2).max(120),
  framework: z.enum(['bant', 'meddic', 'security', 'rfp']).optional().default('rfp'),
  csvText: z.string().trim().min(5).max(50_000),
});

export const RunRedTeamBody = z.object({
  accountName: z.string().trim().min(2).max(120),
  proposalText: z.string().trim().min(20).max(30_000),
  dealValueUsd: z.number().int().min(0).max(1_000_000_000).optional(),
});

export const IngestCallBody = z.object({
  provider: z.enum(['gong', 'zoom', 'teams', 'meet', 'manual']).optional().default('gong'),
  title: z.string().trim().min(2).max(160),
  accountName: z.string().trim().max(120).optional().default(''),
  transcriptText: z.string().trim().min(10).max(50_000),
});

export const ResolveContradictionBody = z.object({
  decision: z.enum(['resolved', 'dismissed']),
  winningClaimId: Ulid.optional(),
});

export const CreateStoryReelBody = z.object({
  title: z.string().trim().min(2).max(160),
  persona: z.string().trim().max(80).optional().default('Executive'),
  introText: z.string().trim().max(400).optional().default(''),
  outroText: z.string().trim().max(400).optional().default(''),
  segments: z
    .array(
      z.object({
        videoId: z.string().trim().min(1).max(80),
        videoTitle: z.string().trim().min(1).max(160),
        chapterTitle: z.string().trim().min(1).max(160),
        startMs: z.number().int().min(0),
        endMs: z.number().int().min(1000),
      }),
    )
    .min(1)
    .max(25),
});
