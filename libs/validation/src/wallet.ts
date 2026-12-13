import { z } from 'zod';

export const createCashbackCreditSchema = z.object({
  amountPaise: z.number().int().positive().max(100_000_000),
  idempotencyKey: z.string().trim().min(8).max(128),
  description: z.string().trim().min(3).max(240),
  referenceType: z.string().trim().max(40).optional(),
  referenceId: z.string().trim().max(120).optional(),
});
