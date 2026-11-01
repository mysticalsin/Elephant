import { z } from 'zod';
import { IdSchema } from './common.js';

export const PatchVideoBody = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(5000).optional(),
  serviceLineId: IdSchema.nullable().optional(),
  offerId: IdSchema.nullable().optional(),
  useCaseIds: z.array(IdSchema).optional(),
  language: z.string().min(1).max(10).optional(),
  ownerUserId: IdSchema.nullable().optional(),
});
export type PatchVideoBody = z.infer<typeof PatchVideoBody>;
