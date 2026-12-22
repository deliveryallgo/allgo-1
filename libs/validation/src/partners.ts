import { z } from 'zod';
import { PARTNER_CAPABILITIES } from '@org/constants';
import { imageUrlSchema } from './auth';

export const uploadPartnerDocumentSchema = z.object({
  documentType: z.enum(['driving_license', 'national_id', 'police_clearance']),
  documentNumber: z.string().trim().min(2).max(60).optional(),
  documentUrl: imageUrlSchema,
});

export const partnerOnboardingSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  avatarUrl: imageUrlSchema,
  vehicleImageUrl: imageUrlSchema,
  city: z.string().trim().min(2).max(80),
  serviceLatitude: z.number().min(-90).max(90),
  serviceLongitude: z.number().min(-180).max(180),
  capabilities: z
    .array(
      z.enum([
        PARTNER_CAPABILITIES.DELIVERY,
        PARTNER_CAPABILITIES.RIDE,
        PARTNER_CAPABILITIES.PARCEL,
        PARTNER_CAPABILITIES.LAUNDRY,
      ]),
    )
    .min(1),
  vehicle: z.object({
    vehicleType: z.enum(['bicycle', 'scooter', 'motorcycle', 'auto', 'car', 'van', 'walk']),
    make: z.string().trim().min(1).max(60),
    model: z.string().trim().min(1).max(60),
    registrationNumber: z.string().trim().min(4).max(30),
    color: z.string().trim().max(30).optional(),
  }),
  documents: z
    .array(uploadPartnerDocumentSchema)
    .min(1, 'At least one verification document is required'),
});

export const partnerAvailabilitySchema = z.object({
  isOnline: z.boolean(),
  activeCapability: z
    .enum([
      PARTNER_CAPABILITIES.DELIVERY,
      PARTNER_CAPABILITIES.RIDE,
      PARTNER_CAPABILITIES.PARCEL,
      PARTNER_CAPABILITIES.LAUNDRY,
    ])
    .optional(),
});

export const requestPayoutSchema = z.object({
  amount: z.number().positive(),
  currency: z.string().trim().length(3).optional(),
});

export const deliveryProofSchema = z.object({
  recipientName: z.string().trim().min(1).max(120).optional(),
  photoUrl: z.string().url().optional(),
  otpCode: z.string().trim().min(4).max(12).optional(),
  otpVerified: z.string().trim().min(4).max(12).optional(),
  notes: z.string().trim().max(300).optional(),
});
