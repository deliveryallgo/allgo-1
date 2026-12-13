import { z } from 'zod';
import { platformServiceTypeSchema } from './platform.js';

export const pricingServiceTypeSchema = z.union([platformServiceTypeSchema, z.literal('default')]);

export const upsertPricingRuleSchema = z.object({
  baseDeliveryFeePaise: z.number().int().min(0).max(10_000_000),
  perKmFeePaise: z.number().int().min(0).max(1_000_000),
  extraStopFeePaise: z.number().int().min(0).max(1_000_000).default(1500),
  platformFeePaise: z.number().int().min(0).max(1_000_000),
  taxRateBps: z.number().int().min(0).max(10_000),
  partnerPayoutBps: z.number().int().min(0).max(10_000).default(8000),
  sizeMultipliers: z
    .record(z.string().trim().min(1).max(40), z.number().positive().max(20))
    .nullable()
    .optional(),
  isActive: z.boolean().default(true),
});

const platformCouponFields = {
  title: z.string().trim().min(2).max(160),
  code: z.string().trim().min(2).max(64).regex(/^[A-Za-z0-9_-]+$/),
  discountType: z.enum(['percentage', 'flat']),
  discountValue: z.number().positive(),
  minOrderAmount: z.number().nonnegative().optional(),
  maxRedemptions: z.number().int().positive().nullable().optional(),
  maxRedemptionsPerCustomer: z.number().int().positive().nullable().optional(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  isActive: z.boolean().default(true),
};

export const createPlatformCouponSchema = z
  .object(platformCouponFields)
  .refine((value) => value.endsAt > value.startsAt, {
    message: 'Coupon end time must be after its start time',
    path: ['endsAt'],
  })
  .refine((value) => value.discountType !== 'percentage' || value.discountValue <= 100, {
    message: 'Percentage discount cannot exceed 100%',
    path: ['discountValue'],
  });

export const updatePlatformCouponSchema = z
  .object({
    title: platformCouponFields.title.optional(),
    code: platformCouponFields.code.optional(),
    discountType: platformCouponFields.discountType.optional(),
    discountValue: platformCouponFields.discountValue.optional(),
    minOrderAmount: platformCouponFields.minOrderAmount,
    maxRedemptions: platformCouponFields.maxRedemptions,
    maxRedemptionsPerCustomer: platformCouponFields.maxRedemptionsPerCustomer,
    startsAt: platformCouponFields.startsAt.optional(),
    endsAt: platformCouponFields.endsAt.optional(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => !value.startsAt || !value.endsAt || value.endsAt > value.startsAt, {
    message: 'Coupon end time must be after its start time',
    path: ['endsAt'],
  })
  .refine((value) => value.discountType !== 'percentage' || (value.discountValue ?? 0) <= 100, {
    message: 'Percentage discount cannot exceed 100%',
    path: ['discountValue'],
  });
