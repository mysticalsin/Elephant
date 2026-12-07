import '../zod-jitless.js';
import { z } from 'zod';
import { IdSchema as Ulid } from './common.js';

export const CreateDealRoomBody = z.object({
  title: z.string().trim().min(2).max(160),
  accountName: z.string().trim().min(1).max(120),
  accountDomain: z.string().trim().max(120).optional().default(''),
  welcomeMessage: z.string().trim().max(2000).optional().default(''),
  accessMode: z.enum(['public', 'email']).optional().default('public'),
  requireNda: z.boolean().optional().default(false),
  ndaTitle: z.string().trim().min(2).max(160).optional(),
  ndaBody: z.string().trim().max(8000).optional(),
  ndaVersion: z.string().trim().max(32).optional(),
  landingId: Ulid.optional(),
  bidId: Ulid.optional(),
  shareId: Ulid.optional(),
  documentShareId: Ulid.optional(),
  introCaption: z.string().trim().max(200).optional().default(''),
  expiresInDays: z.number().int().min(1).max(365).optional(),
  milestones: z
    .array(
      z.object({
        title: z.string().trim().min(2).max(160),
        ownerSide: z.enum(['seller', 'buyer', 'joint']).optional().default('joint'),
        ownerName: z.string().trim().max(80).optional().default(''),
        dueDate: z.string().trim().max(32).optional(),
        linkedArtifactUrl: z.string().trim().max(500).optional(),
      }),
    )
    .max(30)
    .optional()
    .default([]),
});

export const UpdateDealRoomBody = z
  .object({
    title: z.string().trim().min(2).max(160).optional(),
    welcomeMessage: z.string().trim().max(2000).optional(),
    requireNda: z.boolean().optional(),
    ndaTitle: z.string().trim().min(2).max(160).optional(),
    ndaBody: z.string().trim().max(8000).optional(),
    ndaVersion: z.string().trim().max(32).optional(),
    introCaption: z.string().trim().max(200).optional(),
    revoked: z.boolean().optional(),
  })
  .strict();

export const CreateMilestoneBody = z.object({
  title: z.string().trim().min(2).max(160),
  ownerSide: z.enum(['seller', 'buyer', 'joint']).optional().default('joint'),
  ownerName: z.string().trim().max(80).optional().default(''),
  dueDate: z.string().trim().max(32).optional(),
  linkedArtifactUrl: z.string().trim().max(500).optional(),
});

export const UpdateMilestoneBody = z
  .object({
    title: z.string().trim().min(2).max(160).optional(),
    ownerSide: z.enum(['seller', 'buyer', 'joint']).optional(),
    ownerName: z.string().trim().max(80).optional(),
    dueDate: z.string().trim().max(32).nullable().optional(),
    status: z.enum(['todo', 'in_progress', 'blocked', 'done']).optional(),
  })
  .strict();

export const AcceptDealRoomNdaBody = z.object({
  signerEmail: z.string().trim().email().max(254),
  signerName: z.string().trim().min(2).max(120),
});

export const AskDealRoomBody = z.object({
  question: z.string().trim().min(2).max(600),
  viewerEmail: z.string().trim().email().max(254).optional(),
});

export const SaveRoiScenarioBody = z.object({
  name: z.string().trim().min(2).max(120),
  authorEmail: z.string().trim().email().max(254).optional(),
  teamSize: z.number().min(1).max(100_000),
  hourlyCostUsd: z.number().min(1).max(2000),
  hoursSavedPerWeekPerPerson: z.number().min(0).max(40),
  annualSoftwareCostUsd: z.number().min(0).max(50_000_000),
  implementationCostUsd: z.number().min(0).max(10_000_000),
  adoptionRatePct: z.number().min(10).max(100).optional(),
});

export const CreateAnnotationBody = z.object({
  targetKind: z.enum(['video', 'document', 'slide', 'milestone']),
  targetId: z.string().trim().max(80).optional().default(''),
  anchorLabel: z.string().trim().max(60).optional().default(''),
  authorName: z.string().trim().min(1).max(100),
  authorEmail: z.string().trim().email().max(254).optional(),
  body: z.string().trim().min(1).max(2000),
});

export const RecordDwellBody = z.object({
  documentId: z.string().trim().min(1).max(80),
  pageNumber: z.number().int().min(1).max(2000).optional().default(1),
  dwellMs: z.number().int().min(100).max(3_600_000),
  viewerEmail: z.string().trim().email().max(254).optional(),
  analyticsConsent: z.boolean(),
});

export const UpdateRoomSyncBody = z.object({
  hostEmail: z.string().trim().max(254).optional().default(''),
  activeTab: z.enum(['overview', 'videos', 'documents', 'map', 'roi', 'concierge', 'comments']),
  activeVideoId: z.string().trim().max(80).nullable().optional(),
  videoTimeSec: z.number().int().min(0).max(86_400).optional().default(0),
  videoPlaying: z.boolean().optional().default(false),
  activeDocId: z.string().trim().max(80).nullable().optional(),
  activeDocPage: z.number().int().min(1).max(2000).optional().default(1),
  activeRoiScenarioId: z.string().trim().max(80).nullable().optional(),
});
