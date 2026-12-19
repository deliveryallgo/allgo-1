import { z } from 'zod';

export const upsertAppConfigSchema = z.object({ value: z.unknown() });

export const platformServiceTypeSchema = z.enum([
  'food',
  'grocery',
  'parcel',
  'documents',
  'mobility',
  'medicine',
  'electronics',
  'beauty',
  'gift_items',
  'laundry',
  'home_services',
  'gift_cards',
  'insurance',
]);

export const platformServiceStatusSchema = z.enum(['active', 'coming_soon', 'disabled']);

export const createPlatformServiceSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  name: z.string().trim().min(1).max(100),
  iconUrl: z.string().url().nullable().optional(),
  sortOrder: z.number().int().min(0).default(0),
  serviceType: platformServiceTypeSchema,
  status: platformServiceStatusSchema.default('active'),
  showOnHome: z.boolean().default(true),
  cityAreas: z.array(z.string().trim().min(1).max(100)).nullable().optional(),
});

export const updatePlatformServiceSchema = createPlatformServiceSchema.partial();

const platformBannerFields = {
  title: z.string().trim().min(1).max(120),
  subtitle: z.string().trim().max(240).nullable().optional(),
  imageUrl: z.string().url(),
  deepLink: z.string().trim().max(500).nullable().optional(),
  placement: z.enum(['home_carousel', 'all_services_promo']).default('home_carousel'),
  sortOrder: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  targetCities: z.array(z.string().trim().min(1).max(100)).nullable().optional(),
};

export const createPlatformBannerSchema = z
  .object(platformBannerFields)
  .refine((value) => !value.startsAt || !value.endsAt || value.startsAt <= value.endsAt, {
    message: 'Banner end time must be after its start time',
    path: ['endsAt'],
  });

export const updatePlatformBannerSchema = z
  .object(platformBannerFields)
  .partial()
  .refine((value) => !value.startsAt || !value.endsAt || value.startsAt <= value.endsAt, {
    message: 'Banner end time must be after its start time',
    path: ['endsAt'],
  });

export const updateNotificationPreferencesSchema = z.object({
  pushEnabled: z.boolean().optional(),
  orderUpdates: z.boolean().optional(),
  promotions: z.boolean().optional(),
  securityAlerts: z.boolean().optional(),
});

export type UpdateNotificationPreferencesInput = z.infer<
  typeof updateNotificationPreferencesSchema
>;
