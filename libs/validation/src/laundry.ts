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
  deliveryDate: z.string().trim().min(4).max(32),
  deliverySlot: z.string().trim().min(2).max(64),
  pickupAddress: z.string().trim().min(5).max(500),
  instructions: z.string().trim().max(500).optional(),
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
