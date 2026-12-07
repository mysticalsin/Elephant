import '../zod-jitless.js';
import { z } from 'zod';
import { IdSchema as Ulid } from './common.js';

export const CreateOutboundSequenceBody = z.object({
  name: z.string().trim().min(2).max(140),
  triggerSignal: z.string().trim().min(2).max(120),
  accountName: z.string().trim().min(2).max(120).optional().default('Target Account'),
  proofHeadline: z.string().trim().min(2).max(160),
  proofUrl: z.string().trim().min(5).max(400),
});

export const EnrollOutboundBody = z.object({
  sequenceId: Ulid,
  prospectEmail: z.string().trim().email().max(254),
  accountName: z.string().trim().max(120).optional().default(''),
  dealRoomId: Ulid.optional(),
});

export const EvaluateOutboundEngagementBody = z.object({
  heatScore: z.number().int().min(0).max(100).optional().default(0),
  roomOpened: z.boolean().optional().default(false),
  repliedText: z.string().trim().max(1000).optional(),
});

export const CreateSandboxBody = z.object({
  companyName: z.string().trim().min(2).max(120),
  prospectEmail: z.string().trim().email().max(254).optional().default(''),
  sourceUrl: z.string().trim().max(300).optional().default(''),
});

export const CreatePartnerPortalBody = z.object({
  partnerName: z.string().trim().min(2).max(120),
  coBrandedHeadline: z.string().trim().min(2).max(200),
  welcomeNote: z.string().trim().max(1000).optional().default(''),
  accentColor: z.string().trim().max(32).optional().default('#6366f1'),
  logoUrl: z.string().trim().max(300).optional().default(''),
});

export const CreateAdvocateBody = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  company: z.string().trim().min(2).max(120),
  industry: z.string().trim().max(80).optional().default('Enterprise'),
  title: z.string().trim().max(120).optional().default(''),
  quoteText: z.string().trim().min(5).max(1000),
  maxCallsPerQuarter: z.number().int().min(1).max(20).optional().default(3),
});

export const ApproveAdvocateQuoteBody = z.object({
  decision: z.enum(['approved', 'declined']),
});

export const CreateEventBoothBody = z.object({
  eventName: z.string().trim().min(2).max(140),
  boothCode: z.string().trim().max(40).optional().default(''),
  headline: z.string().trim().min(2).max(200),
  followupRoomId: Ulid.optional(),
  leadMagnetId: Ulid.optional(),
});

export const EventCheckinBody = z.object({
  email: z.string().trim().email().max(254),
  name: z.string().trim().max(120).optional().default(''),
  company: z.string().trim().max(120).optional().default(''),
  topicInterest: z.string().trim().max(200).optional().default(''),
});

export const CreateBookingLinkBody = z.object({
  ownerName: z.string().trim().min(2).max(120),
  ownerEmail: z.string().trim().email().max(254),
  provider: z.enum(['calcom', 'calendly', 'google']).optional().default('calcom'),
  bookingUrl: z.string().trim().url().max(400),
  industry: z.string().trim().max(80).optional(),
  region: z.string().trim().max(80).optional(),
  roundRobinWeight: z.number().int().min(1).max(10).optional().default(1),
});

export const CreateExecutiveBriefBody = z.object({
  roomId: Ulid.optional(),
  accountName: z.string().trim().min(2).max(120),
  championName: z.string().trim().max(120).optional().default(''),
  bossTitle: z.string().trim().max(80).optional().default('CFO / VP'),
  roiAnnualSavingsUsd: z.number().min(0).max(1_000_000_000).optional(),
  paybackMonths: z.number().min(0.5).max(120).optional(),
});
