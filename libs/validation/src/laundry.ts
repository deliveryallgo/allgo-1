import { z } from 'zod';

export const LAUNDRY_BOOKING_STATUSES = [
  'booking_placed',
  'accepted',
  'rejected',
  'pickup_assigned',
  'picked_up',
  'processing',
  'ready',
  'out_for_delivery',
  'delivered',
  'cancelled',
] as const;

export const LAUNDRY_PROCESSING_STAGES = ['washing', 'ironing', 'ready'] as const;

export const LAUNDRY_CARE_PREFERENCES = ['fold', 'hang', 'starch', 'delicate'] as const;

export const createLaundryServiceSchema = z.object({
  storeId: z.string().uuid(),
  name: z.string().trim().min(2).max(120),
  category: z.enum(['wash_fold', 'wash_iron', 'dry_clean', 'steam_iron', 'shoe_clean']),
  unitType: z.enum(['piece', 'kg', 'pair']).default('piece'),
  price: z.number().positive().max(100000),
  imageUrl: z.string().trim().min(1),
  description: z.string().trim().max(500).optional(),
  estimatedHours: z.number().int().min(1).max(240).default(24),
  isAvailable: z.boolean().default(true),
});

export const updateLaundryServiceSchema = createLaundryServiceSchema
  .omit({ storeId: true })
  .partial();

export const createLaundryBookingSchema = z.object({
  storeId: z.string().uuid(),
  pickupDate: z.string().trim().min(4).max(32),
  pickupSlot: z.string().trim().min(2).max(64),
  pickupWindowStart: z.string().datetime().optional(),
  pickupWindowEnd: z.string().datetime().optional(),
  deliveryDate: z.string().trim().min(4).max(32),
  deliverySlot: z.string().trim().min(2).max(64),
  deliveryWindowStart: z.string().datetime().optional(),
  deliveryWindowEnd: z.string().datetime().optional(),
  pickupAddress: z.string().trim().min(5).max(500),
  instructions: z.string().trim().max(500).optional(),
  stainNotes: z.string().trim().max(500).optional(),
  carePreference: z.enum(LAUNDRY_CARE_PREFERENCES).optional(),
  isExpress: z.boolean().optional(),
  couponCode: z.string().trim().min(1).max(64).optional(),
  paymentMethod: z.enum(['cod', 'wallet', 'online']).default('cod'),
  items: z
    .array(
      z.object({
        serviceId: z.string().uuid(),
        quantity: z.number().int().min(1).max(200),
      }),
    )
    .min(1),
});

export const updateLaundryBookingStatusSchema = z.object({
  status: z.enum(LAUNDRY_BOOKING_STATUSES),
  processingStage: z.enum(LAUNDRY_PROCESSING_STAGES).optional(),
});

export const rateLaundryBookingSchema = z.object({
  rating: z.number().int().min(1).max(5),
  reviewComment: z.string().trim().max(500).optional(),
});

export const intakeLaundryBookingSchema = z
  .object({
    actualWeightKg: z.number().positive().max(500).optional(),
    adjustedTotalAmount: z.number().nonnegative().max(1000000).optional(),
    garmentTagCode: z.string().trim().min(1).max(64).optional(),
    inspectionPhotoUrls: z.array(z.string().trim().min(1).max(2048)).max(20).optional(),
    processingStage: z.enum(LAUNDRY_PROCESSING_STAGES).optional(),
    stainNotes: z.string().trim().max(500).optional(),
    carePreference: z.enum(LAUNDRY_CARE_PREFERENCES).optional(),
  })
  .refine(
    (data) =>
      data.actualWeightKg !== undefined ||
      data.adjustedTotalAmount !== undefined ||
      data.garmentTagCode !== undefined ||
      data.inspectionPhotoUrls !== undefined ||
      data.processingStage !== undefined ||
      data.stainNotes !== undefined ||
      data.carePreference !== undefined,
    { message: 'At least one intake field must be provided' },
  );

export const respondLaundryIntakeSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  paymentMethod: z.enum(['wallet', 'online', 'cod']).optional(),
});

export const rescheduleLaundryBookingSchema = z
  .object({
    pickupDate: z.string().trim().min(4).max(32).optional(),
    pickupSlot: z.string().trim().min(2).max(64).optional(),
    pickupWindowStart: z.string().datetime().optional(),
    pickupWindowEnd: z.string().datetime().optional(),
    deliveryDate: z.string().trim().min(4).max(32).optional(),
    deliverySlot: z.string().trim().min(2).max(64).optional(),
    deliveryWindowStart: z.string().datetime().optional(),
    deliveryWindowEnd: z.string().datetime().optional(),
  })
  .refine(
    (data) =>
      data.pickupDate !== undefined ||
      data.pickupSlot !== undefined ||
      data.deliveryDate !== undefined ||
      data.deliverySlot !== undefined,
    { message: 'At least one pickup or delivery slot field must be provided' },
  );

export const completeLaundryDriverLegSchema = z.object({
  otp: z.string().trim().min(4).max(8).optional(),
  otpCode: z.string().trim().min(4).max(8).optional(),
  proofUrl: z.string().trim().min(1).max(2048).optional(),
  proofPhotoUrl: z.string().trim().min(1).max(2048).optional(),
  bagCount: z.number().int().min(1).max(100).optional(),
  recipientName: z.string().trim().min(1).max(120).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const refundLaundryBookingSchema = z.object({
  reason: z.string().trim().min(3).max(500).optional(),
  amount: z.number().positive().max(1000000).optional(),
  payoutMethod: z.enum(['wallet', 'original_source']).optional(),
});

export const createLaundryClaimSchema = z.object({
  reasons: z.array(z.string().trim().min(1).max(120)).min(1).max(20),
  itemIds: z.array(z.string().uuid()).max(50).optional(),
  note: z.string().trim().max(1000).optional(),
  photoUrls: z.array(z.string().trim().min(1).max(2048)).max(10).optional(),
});
