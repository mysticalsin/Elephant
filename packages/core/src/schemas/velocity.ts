import '../zod-jitless.js';
import { z } from 'zod';
import { IdSchema as Ulid } from './common.js';

export const QuoteLineItemSchema = z.object({
  sku: z.string().trim().min(1).max(40),
  name: z.string().trim().min(2).max(140),
  qty: z.number().int().min(1).max(100_000),
  unitPriceUsd: z.number().min(0).max(10_000_000),
  unitCostUsd: z.number().min(0).max(10_000_000).optional().default(0),
  optional: z.boolean().optional().default(false),
  selected: z.boolean().optional().default(true),
});

export const CreatePricingQuoteBody = z.object({
  roomId: Ulid.optional(),
  accountName: z.string().trim().min(2).max(120),
  currency: z.enum(['USD', 'EUR', 'GBP']).optional().default('USD'),
  lineItems: z.array(QuoteLineItemSchema).min(1).max(30),
  discountPct: z.number().min(0).max(80).optional().default(0),
});

export const ApproveQuoteBody = z.object({
  decision: z.enum(['approved', 'rejected']),
});

export const AcceptQuoteBody = z.object({
  signerEmail: z.string().trim().email().max(254),
});

export const CreateReleaseChannelBody = z.object({
  productName: z.string().trim().min(2).max(120),
  description: z.string().trim().max(600).optional().default(''),
});

export const CreateReleaseVersionBody = z.object({
  channelId: Ulid,
  version: z.string().trim().min(1).max(40),
  osTarget: z.enum(['macos_arm64', 'macos_x64', 'windows_x64', 'linux_x64', 'firmware']),
  filename: z.string().trim().min(2).max(200),
  sha256: z.string().trim().regex(/^[a-f0-9]{64}$/i, 'SHA-256 must be 64 hex chars'),
  signatureStatus: z.enum(['verified', 'unsigned']).optional().default('verified'),
  sizeBytes: z.number().int().min(0).max(100_000_000_000).optional().default(0),
  changelogMd: z.string().trim().max(10_000).optional().default(''),
  documentId: Ulid.optional(),
});

export const CreateTrustArtifactBody = z.object({
  category: z.enum(['soc2', 'iso27001', 'gdpr', 'pentest', 'architecture', 'dpa']),
  title: z.string().trim().min(2).max(160),
  summary: z.string().trim().max(1000).optional().default(''),
  status: z.enum(['verified', 'in_progress', 'audited']).optional().default('verified'),
  ndaRequired: z.boolean().optional().default(false),
  documentId: Ulid.optional(),
});

export const CreateSubprocessorBody = z.object({
  name: z.string().trim().min(2).max(120),
  purpose: z.string().trim().min(2).max(200),
  region: z.string().trim().max(60).optional().default('EU'),
  complianceUrl: z.string().trim().max(300).optional().default(''),
});

export const SubscribePushBody = z.object({
  endpoint: z.string().trim().url().max(600),
  p256dh: z.string().trim().max(300).optional().default(''),
  auth: z.string().trim().max(300).optional().default(''),
});
