import { z } from 'zod';

export const rideWaypointSchema = z.object({
  address: z.string().trim().min(3).max(300),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  sequence: z.number().int().min(1).max(3).optional(),
});

export const rideEstimateSchema = z.object({
  pickupLatitude: z.number().min(-90).max(90),
  pickupLongitude: z.number().min(-180).max(180),
  dropoffLatitude: z.number().min(-90).max(90),
  dropoffLongitude: z.number().min(-180).max(180),
  waypoints: z.array(rideWaypointSchema).max(3).optional(),
  scheduledAt: z.string().datetime().optional(),
  couponCode: z.string().trim().min(2).max(64).optional(),
});

export const rideRequestSchema = rideEstimateSchema.extend({
  categoryId: z.string().uuid(),
  pickupAddress: z.string().trim().min(3).max(300),
  dropoffAddress: z.string().trim().min(3).max(300),
  paymentMethod: z.enum(['online', 'cash', 'wallet']).default('cash'),
  idempotencyKey: z.string().trim().min(8).max(128),
  guestName: z.string().trim().min(2).max(100).optional(),
  guestPhone: z.string().trim().min(7).max(20).optional(),
});

export const startRideTripSchema = z.object({
  startPin: z.string().trim().length(4),
});

export const completeRideTripSchema = z.object({
  actualDistanceKm: z.number().nonnegative().optional(),
  actualDurationMin: z.number().nonnegative().optional(),
  waitingMinutes: z.number().nonnegative().optional(),
  tollFee: z.number().min(0).max(5000).optional(),
});

export const recordRideChargesSchema = z.object({
  waitingMinutes: z.number().int().min(0).max(180).optional(),
  tollFee: z.number().min(0).max(5000).optional(),
});

export const rideHandoffRequestSchema = z.object({
  deliveryJobId: z.string().uuid(),
  categoryId: z.string().uuid(),
  dropoffAddress: z.string().trim().min(3).max(300),
  dropoffLatitude: z.number().min(-90).max(90),
  dropoffLongitude: z.number().min(-180).max(180),
  paymentMethod: z.enum(['online', 'cash', 'wallet']).default('cash'),
  idempotencyKey: z.string().trim().min(8).max(128),
});

export const rideHandoffRespondSchema = z.object({
  accept: z.boolean(),
});

export const rateRideTripSchema = z.object({
  rating: z.number().int().min(1).max(5),
  reviewComment: z.string().trim().max(500).optional(),
  tags: z.array(z.string().trim().min(1).max(64)).max(10).optional(),
});

export const tipRideTripSchema = z.object({
  tipAmount: z.number().positive().max(2000),
});

export const reportRideLostItemSchema = z.object({
  category: z.string().trim().min(2).max(100),
  description: z.string().trim().min(5).max(1000),
  photoUrls: z.array(z.string().trim().min(1).max(2000)).max(5).optional(),
});
