import { PARCEL_SIZES } from '@org/constants';
import { imageUrlSchema } from '@org/validation';
import { z } from 'zod';

export const parcelEstimateSchema = z.object({
  pickupLatitude: z.number().min(-90).max(90),
  pickupLongitude: z.number().min(-180).max(180),
  dropoffLatitude: z.number().min(-90).max(90),
  dropoffLongitude: z.number().min(-180).max(180),
  packageSize: z
    .enum([PARCEL_SIZES.DOCUMENT, PARCEL_SIZES.SMALL, PARCEL_SIZES.MEDIUM, PARCEL_SIZES.LARGE])
    .default(PARCEL_SIZES.SMALL),
});

export const createParcelSchema = parcelEstimateSchema.extend({
  pickupAddress: z.string().min(3).max(300),
  dropoffAddress: z.string().min(3).max(300),
  recipientName: z.string().min(2).max(120),
  recipientPhone: z.string().min(7).max(20),
  packageDescription: z.string().max(300).optional(),
  imageUrl: imageUrlSchema,
  paymentMethod: z.enum(['online', 'cod', 'wallet']).default('online'),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});
