import { PARCEL_SIZES } from '@org/constants';
import { imageUrlSchema } from '@org/validation';
import { z } from 'zod';

export const parcelEstimateStopSchema = z.object({
  address: z.string().trim().min(3).max(300).optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const parcelDropoffStopSchema = z.object({
  address: z.string().trim().min(3).max(300),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  recipientName: z.string().trim().min(1).max(120).optional(),
  recipientPhone: z.string().trim().min(7).max(20).optional(),
});

export const parcelEstimateSchema = z.object({
  pickupLatitude: z.number().min(-90).max(90),
  pickupLongitude: z.number().min(-180).max(180),
  dropoffLatitude: z.number().min(-90).max(90),
  dropoffLongitude: z.number().min(-180).max(180),
  packageSize: z
    .enum([PARCEL_SIZES.DOCUMENT, PARCEL_SIZES.SMALL, PARCEL_SIZES.MEDIUM, PARCEL_SIZES.LARGE])
    .default(PARCEL_SIZES.SMALL),
  weightKg: z.number().positive().max(1000).optional(),
  lengthCm: z.number().int().positive().max(500).optional(),
  widthCm: z.number().int().positive().max(500).optional(),
  heightCm: z.number().int().positive().max(500).optional(),
  goodsCategory: z.string().trim().min(1).max(80).optional(),
  isFragile: z.boolean().optional(),
  declaredValue: z.number().nonnegative().max(1_000_000).optional(),
  helperCount: z.number().int().min(0).max(4).optional(),
  loadingFloor: z.number().int().min(0).max(50).optional(),
  unloadingFloor: z.number().int().min(0).max(50).optional(),
  hasLift: z.boolean().optional(),
  payerRole: z.enum(['sender', 'receiver']).optional(),
  scheduledAt: z.string().datetime().optional(),
  stops: z.array(parcelEstimateStopSchema).max(5).optional(),
});

export const createParcelSchema = parcelEstimateSchema.extend({
  pickupAddress: z.string().min(3).max(300),
  dropoffAddress: z.string().min(3).max(300),
  recipientName: z.string().min(2).max(120),
  recipientPhone: z.string().min(7).max(20),
  packageDescription: z.string().max(300).optional(),
  imageUrl: imageUrlSchema,
  pickupProofUrl: imageUrlSchema.optional(),
  restrictedItemsConfirmed: z.boolean().optional(),
  stops: z.array(parcelDropoffStopSchema).max(5).optional(),
  paymentMethod: z.enum(['online', 'cod', 'wallet']).default('online'),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export const triggerRtoSchema = z.object({
  reason: z.string().trim().min(3).max(500).optional(),
});

export const rateParcelSchema = z.object({
  rating: z.number().int().min(1).max(5),
  tags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  review: z.string().trim().max(1000).optional(),
});

export const parcelInvoiceQuerySchema = z.object({
  gstin: z
    .string()
    .trim()
    .min(5)
    .max(20)
    .regex(/^[A-Za-z0-9]+$/, 'Invalid GSTIN format')
    .optional(),
});

export const parcelHandoverProofSchema = z.object({
  mode: z.enum(['pickup', 'delivery']).default('pickup'),
  recipientName: z.string().trim().min(1).max(120),
  otpCode: z.string().trim().max(8).optional(),
  notes: z.string().trim().max(500).optional(),
  photoUrl: imageUrlSchema.optional(),
});
