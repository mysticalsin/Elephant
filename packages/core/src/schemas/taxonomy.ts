import { z } from 'zod';

export const TaxonomyKind = z.enum(['service_line', 'offer', 'use_case']);
export type TaxonomyKind = z.infer<typeof TaxonomyKind>;

export const CreateTaxonomyTermBody = z.object({
  kind: TaxonomyKind,
  name: z.string().trim().min(1).max(80),
});
export type CreateTaxonomyTermBody = z.infer<typeof CreateTaxonomyTermBody>;
