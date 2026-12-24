import { z } from 'zod';

const addressJsonSchema = z.object({
  line1: z.string().trim().min(2).max(200),
  line2: z.string().trim().max(200).optional(),
  landmark: z.string().trim().max(120).optional(),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  postalCode: z.string().trim().min(3).max(20),
  country: z.string().trim().min(2).max(40).default('IN'),
});

export const recordConsentSchema = z.object({
  purpose: z.string().trim().min(2).max(80),
  noticeVersion: z.string().trim().min(1).max(40),
});

export const updateCustomerComplianceProfileSchema = z.object({
  adultConfirmed: z.boolean().optional(),
  language: z.string().trim().min(2).max(16).optional(),
  emergencyName: z.string().trim().min(2).max(100).optional().nullable(),
  emergencyPhone: z.string().trim().min(7).max(24).optional().nullable(),
});

export const upsertPartnerPersonalSchema = z.object({
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format'),
  gender: z.enum(['male', 'female', 'other', 'prefer_not_to_say']).optional(),
  alternatePhone: z.string().trim().min(7).max(24).optional().nullable(),
  currentAddress: addressJsonSchema,
  permanentAddress: addressJsonSchema.optional().nullable(),
  languages: z.array(z.string().trim().min(2).max(32)).max(10).optional(),
  emergencyName: z.string().trim().min(2).max(100),
  emergencyPhone: z.string().trim().min(7).max(24),
  bloodGroup: z
    .enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])
    .optional()
    .nullable(),
  nomineeName: z.string().trim().min(2).max(100).optional().nullable(),
  nomineeRelation: z.string().trim().min(2).max(50).optional().nullable(),
  eshramUan: z
    .string()
    .trim()
    .regex(/^\d{12}$/, 'e-Shram UAN must be 12 digits')
    .optional()
    .nullable(),
});

export const upsertMerchantLegalSchema = z.object({
  legalName: z.string().trim().min(2).max(160),
  constitution: z.enum([
    'individual',
    'proprietorship',
    'partnership',
    'llp',
    'company',
    'other',
  ]),
  registeredAddress: addressJsonSchema,
  ownerName: z.string().trim().min(2).max(120),
  ownerPhone: z.string().trim().min(7).max(24),
  ownerEmail: z.string().trim().email().optional().nullable(),
  agreementVersion: z.string().trim().min(1).max(40).optional(),
  agreementAccepted: z.boolean().optional(),
});

export const updateMerchantCommissionSchema = z.object({
  commissionBps: z.number().int().min(0).max(10_000),
});

export const upsertPayoutAccountSchema = z
  .object({
    ownerType: z.enum(['merchant', 'partner']),
    ownerId: z.string().uuid(),
    holderName: z.string().trim().min(2).max(120),
    ifsc: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Invalid IFSC code')
      .optional(),
    accountLast4: z
      .string()
      .trim()
      .regex(/^\d{4}$/, 'Provide only the last 4 digits of the bank account')
      .optional(),
    upiId: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/, 'Invalid UPI ID')
      .optional(),
    providerAccountRef: z.string().trim().min(2).max(120).optional(),
  })
  .refine((data) => Boolean(data.providerAccountRef || data.upiId || (data.ifsc && data.accountLast4)), {
    message: 'Provide a payout provider reference, UPI ID, or IFSC + account last 4 digits',
  });

export const submitKycDocumentSchema = z
  .object({
    subjectType: z.enum(['merchant', 'store', 'partner', 'vehicle']),
    subjectId: z.string().uuid(),
    docType: z.string().trim().min(2).max(60).toLowerCase(),
    documentNumber: z.string().trim().min(2).max(64).optional(),
    fileKey: z.string().trim().min(2).max(300).optional(),
    verifyMethod: z.string().trim().min(2).max(60).optional(),
    verifyRef: z.string().trim().min(2).max(120).optional(),
    validUntil: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format')
      .optional()
      .nullable(),
  })
  .superRefine((data, ctx) => {
    if (data.docType === 'aadhaar') {
      if (data.documentNumber) {
        ctx.addIssue({
          code: 'custom',
          path: ['documentNumber'],
          message: 'Aadhaar numbers must not be stored. Submit verification result only.',
        });
      }
      if (data.fileKey) {
        ctx.addIssue({
          code: 'custom',
          path: ['fileKey'],
          message: 'Aadhaar copies must not be stored. Submit verification result only.',
        });
      }
      if (!data.verifyMethod || !data.verifyRef) {
        ctx.addIssue({
          code: 'custom',
          path: ['verifyRef'],
          message: 'Aadhaar verification requires verifyMethod and verifyRef.',
        });
      }
    }
  });

export const reviewKycDocumentSchema = z.object({
  status: z.enum(['verified', 'rejected', 'expired']),
  validUntil: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format')
    .optional()
    .nullable(),
  notes: z.string().trim().max(500).optional(),
});

export const upsertKycRequirementSchema = z.object({
  subjectType: z.enum(['merchant', 'store', 'partner', 'vehicle']),
  service: z.string().trim().min(2).max(40).toLowerCase(),
  docType: z.string().trim().min(2).max(60).toLowerCase(),
  motorOnly: z.boolean().default(false),
});

export const customerActivityQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursorCreatedAt: z.string().datetime().optional(),
  cursorSourceId: z.string().uuid().optional(),
  activityType: z.enum(['order', 'ride', 'parcel', 'laundry']).optional(),
});
