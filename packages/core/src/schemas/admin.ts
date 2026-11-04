import { z } from 'zod';
import { MAX_RETENTION_MONTHS, MIN_RETENTION_MONTHS } from '../audit.js';
import { EmailSchema, IdSchema } from './common.js';

export const MAX_ALIASES = 20;
const customerName = z.string().trim().min(1).max(120);

const aliases = z
  .array(customerName)
  .max(MAX_ALIASES)
  .transform((list) => {
    const seen = new Set<string>();
    return list.filter((a) => {
      const key = a.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });

export const CreateCustomerBody = z.object({ name: customerName, aliases: aliases.optional() });
export type CreateCustomerBody = z.infer<typeof CreateCustomerBody>;

export const PatchCustomerBody = z.object({
  name: customerName.optional(),
  aliases: aliases.optional(),
});
export type PatchCustomerBody = z.infer<typeof PatchCustomerBody>;

export const CreateIgnoredOrgBody = z.object({
  name: customerName,
  reason: z.string().trim().min(1).max(500).optional(),
});
export type CreateIgnoredOrgBody = z.infer<typeof CreateIgnoredOrgBody>;

const DOMAIN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
export const CreateAllowedDomainBody = z.object({
  domain: z.string().trim().toLowerCase().max(253).regex(DOMAIN, 'Invalid domain'),
});
export type CreateAllowedDomainBody = z.infer<typeof CreateAllowedDomainBody>;

export const PatchUserBody = z
  .object({ role: z.enum(['admin', 'member']).optional(), disabled: z.boolean().optional() })
  .refine((v) => v.role !== undefined || v.disabled !== undefined, 'Nothing to change');
export type PatchUserBody = z.infer<typeof PatchUserBody>;

export const PutSettingsBody = z.object({
  retentionMonths: z.number().int().min(MIN_RETENTION_MONTHS).max(MAX_RETENTION_MONTHS),
});
export type PutSettingsBody = z.infer<typeof PutSettingsBody>;

/** `createdAt:id` (epoch ms, ULID): position after the last row of the previous page. */
export const CursorSchema = z.string().regex(/^\d{1,16}:[0-9A-HJKMNP-TV-Z]{26}$/, 'Invalid cursor');

export const PageQuery = z.object({
  cursor: CursorSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const AdminVideoListQuery = PageQuery.extend({
  status: z.enum(['processing', 'needs_review', 'published', 'archived', 'deleted']).optional(),
  section: z.enum(['customers', 'anonymised']).optional(),
  q: z.string().trim().max(100).optional(),
});
export type AdminVideoListQuery = z.infer<typeof AdminVideoListQuery>;

export const AuditListQuery = PageQuery.extend({
  action: z.string().max(64).optional(),
  targetType: z.string().max(64).optional(),
  targetId: z.string().max(64).optional(),
});
export type AuditListQuery = z.infer<typeof AuditListQuery>;

export const ReviewQuery = z.object({ versionId: IdSchema.optional() });

export const PrivacyExportQuery = z.object({ email: EmailSchema });

/** `confirm` must repeat the address, so an erase cannot be sent by accident. */
export const PrivacyEraseBody = z
  .object({ email: EmailSchema, confirm: EmailSchema })
  .refine((b) => b.email === b.confirm, { message: 'confirm must match email', path: ['confirm'] });
export type PrivacyEraseBody = z.infer<typeof PrivacyEraseBody>;
