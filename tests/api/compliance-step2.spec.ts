import { BadRequestException } from '@nestjs/common';
import type { AuthenticatedIdentity } from '@org/types';
import {
  submitKycDocumentSchema,
  upsertPartnerPersonalSchema,
  upsertPayoutAccountSchema,
} from '@org/validation';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  decryptKycNumber,
  encryptKycNumber,
} from '../../apps/api/src/compliance/kyc-crypto.js';
import { ComplianceService } from '../../apps/api/src/compliance/compliance.service.js';

const mockInsert = vi.fn();
const mockGetDb = vi.fn(() => ({ insert: mockInsert }));

vi.mock('@org/database', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    getDb: () => mockGetDb(),
  };
});

function makePartnerIdentity(partnerId: string): AuthenticatedIdentity {
  return {
    userId: 'user-p1',
    email: 'partner@allgo.test',
    name: 'Partner One',
    role: 'driver',
    appAccess: [],
    platformStaff: null,
    customerProfile: null,
    merchantMemberships: [],
    mobilityPartner: {
      id: partnerId,
      fullName: 'Partner One',
      verificationStatus: 'pending',
      status: 'active',
    },
  } as unknown as AuthenticatedIdentity;
}

describe('Step 2 Compliance schemas, crypto & service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env['KYC_ENCRYPTION_KEY'] = 'unit-test-kyc-encryption-key-32-chars-min';
  });

  it('encrypts and decrypts PAN numbers with AES-256-GCM and exposes only last 4 chars', () => {
    const { encrypted, last4 } = encryptKycNumber('abcde 1234 f');
    expect(last4).toBe('234F');
    expect(encrypted.toString('utf8')).not.toContain('ABCDE');
    expect(decryptKycNumber(encrypted)).toBe('ABCDE1234F');

    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 0xff;
    expect(() => decryptKycNumber(tampered)).toThrow();
  });

  it('rejects Aadhaar numbers and file copies while allowing result-only verification', () => {
    const subjectId = '11111111-1111-4111-8111-111111111111';
    expect(
      submitKycDocumentSchema.safeParse({
        subjectType: 'partner',
        subjectId,
        docType: 'aadhaar',
        documentNumber: '123456789012',
        verifyMethod: 'digilocker',
        verifyRef: 'ref-1',
      }).success,
    ).toBe(false);

    expect(
      submitKycDocumentSchema.safeParse({
        subjectType: 'partner',
        subjectId,
        docType: 'aadhaar',
        fileKey: 'private/aadhaar.jpg',
        verifyMethod: 'digilocker',
        verifyRef: 'ref-1',
      }).success,
    ).toBe(false);

    expect(
      submitKycDocumentSchema.safeParse({
        subjectType: 'partner',
        subjectId,
        docType: 'aadhaar',
        verifyMethod: 'digilocker',
        verifyRef: 'digilocker-ref-999',
      }).success,
    ).toBe(true);
  });

  it('enforces masked payout account fields and valid IFSC / e-Shram UAN', () => {
    const ownerId = '22222222-2222-4222-8222-222222222222';
    expect(
      upsertPayoutAccountSchema.safeParse({
        ownerType: 'merchant',
        ownerId,
        holderName: 'Spice House',
        ifsc: 'HDFC0001234',
        accountLast4: '123456789012', // full account number must be rejected
      }).success,
    ).toBe(false);

    expect(
      upsertPayoutAccountSchema.safeParse({
        ownerType: 'merchant',
        ownerId,
        holderName: 'Spice House',
        ifsc: 'HDFC0001234',
        accountLast4: '4321',
      }).success,
    ).toBe(true);

    expect(
      upsertPartnerPersonalSchema.safeParse({
        dateOfBirth: '1998-05-10',
        currentAddress: {
          line1: '12 Anna Salai',
          city: 'Chennai',
          state: 'Tamil Nadu',
          postalCode: '600002',
        },
        emergencyName: 'Priya',
        emergencyPhone: '9876543210',
        eshramUan: '12345',
      }).success,
    ).toBe(false);
  });

  it('encrypts PAN on submitKycDocument and never exposes raw ciphertext', async () => {
    const partnerId = '33333333-3333-4333-8333-333333333333';
    const createdAt = new Date('2026-12-22T10:00:00.000Z');
    mockInsert.mockReturnValueOnce({
      values: (vals: Record<string, unknown>) => {
        expect(Buffer.isBuffer(vals['numberEncrypted'])).toBe(true);
        expect(vals['numberLast4']).toBe('234F');
        return {
          returning: () =>
            Promise.resolve([
              {
                id: 'doc-1',
                subjectType: 'partner',
                subjectId: partnerId,
                docType: 'pan',
                numberEncrypted: vals['numberEncrypted'],
                numberLast4: '234F',
                fileKey: 'private/pan-1.jpg',
                verifyMethod: null,
                verifyRef: null,
                status: 'uploaded',
                validUntil: null,
                verifiedBy: null,
                verifiedAt: null,
                createdAt,
              },
            ]),
        };
      },
    });

    const service = new ComplianceService();
    const result = await service.submitKycDocument(makePartnerIdentity(partnerId), {
      subjectType: 'partner',
      subjectId: partnerId,
      docType: 'pan',
      documentNumber: 'ABCDE1234F',
      fileKey: 'private/pan-1.jpg',
    });

    expect(result).toEqual({
      id: 'doc-1',
      subjectType: 'partner',
      subjectId: partnerId,
      docType: 'pan',
      numberLast4: '234F',
      hasFile: true,
      verifyMethod: null,
      verifyRef: null,
      status: 'uploaded',
      validUntil: null,
      verifiedBy: null,
      verifiedAt: null,
      createdAt,
    });
    expect('numberEncrypted' in result).toBe(false);
    expect('fileKey' in result).toBe(false);
  });

  it('rejects under-18 partner personal registration', async () => {
    const partnerId = '33333333-3333-4333-8333-333333333333';
    const service = new ComplianceService();
    await expect(
      service.upsertPartnerPersonal(makePartnerIdentity(partnerId), {
        dateOfBirth: '2015-01-01',
        currentAddress: {
          line1: '12 Main St',
          city: 'Chennai',
          state: 'TN',
          postalCode: '600001',
          country: 'IN',
        },
        emergencyName: 'Parent',
        emergencyPhone: '9876543210',
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
