import { z } from 'zod';

export const createSupportTicketSchema = z.object({
  subject: z.string().trim().min(3).max(160),
  category: z.string().trim().min(1).max(60).default('general'),
  orderId: z.string().uuid().optional(),
  message: z.string().trim().min(1).max(4000),
});

export const createSupportMessageSchema = z.object({
  body: z.string().trim().min(1).max(4000),
});

export const updateSupportTicketSchema = z.object({
  status: z.enum(['open', 'in_progress', 'resolved', 'closed']),
});

export const createFaqSchema = z.object({
  category: z.string().trim().min(1).max(60).default('general'),
  question: z.string().trim().min(5).max(300),
  answer: z.string().trim().min(1).max(5000),
  sortOrder: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});

export const updateFaqSchema = createFaqSchema.partial();

export const createContentPageSchema = z.object({
  slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  title: z.string().trim().min(2).max(160),
  bodyMarkdown: z.string().trim().min(1).max(50000),
});

export const updateContentPageSchema = createContentPageSchema.omit({ slug: true }).partial();

export const supportConfigSchema = z.object({
  supportHours: z.string().trim().max(160),
  phone: z.string().trim().max(32).default(''),
  email: z.string().trim().max(160).default(''),
  chatUrl: z.string().url().max(500).optional(),
  timeZone: z.string().trim().min(1).max(80),
  openTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  closeTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  daysOpen: z.array(z.number().int().min(0).max(6)).min(1).max(7),
});
