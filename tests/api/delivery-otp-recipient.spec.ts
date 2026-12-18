import { BadRequestException } from '@nestjs/common';
import { DELIVERY_JOB_STATUSES } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PartnersService } from '../../apps/api/src/partners/partners.service';

const { mockDb, sendOtpSms } = vi.hoisted(() => ({
  mockDb: { select: vi.fn(), update: vi.fn(), insert: vi.fn() },
  sendOtpSms: vi.fn(),
}));

vi.mock('@org/database', async () => {
  const actual = await vi.importActual('@org/database');
  return { ...actual, getDb: () => mockDb };
});

vi.mock('../../packages/notifications/src/index', () => ({ sendOtpSms }));

const partnerIdentity: AuthenticatedIdentity = {
  userId: 'partner-user-1',
  sessionId: 'session-1',
  name: 'Partner',
  email: 'partner@example.test',
  isPlaceholderEmail: false,
  phoneNumber: null,
  phoneNumberVerified: false,
  role: 'partner',
  banned: false,
  appAccess: [],
  platformStaff: null,
  customerProfile: null,
  merchantMemberships: [],
  mobilityPartner: {
    id: 'partner-1',
    fullName: 'Partner',
    verificationStatus: 'approved',
    capabilities: ['delivery'],
    isOnline: true,
    activeCapability: 'delivery',
  },
};

function setupJob(recipientPhone: string | null) {
  mockDb.select.mockReturnValue({
    from: () => ({
      where: () => ({
        limit: async () => [
          {
            id: 'job-1',
            partnerId: 'partner-1',
            status: DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER,
            recipientPhone,
          },
        ],
      }),
    }),
  });
  mockDb.update.mockReturnValue({
    set: () => ({ where: async () => undefined }),
  });
  mockDb.insert.mockReturnValue({ values: async () => undefined });
}

describe('delivery OTP recipient privacy', () => {
  let service: PartnersService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new PartnersService({} as never);
    sendOtpSms.mockResolvedValue({ delivered: true, status: 'delivered' });
  });

  it('sends the OTP only to the phone saved on the owned delivery job', async () => {
    setupJob('+919876543210');

    const result = await service.generateDeliveryOtp('job-1', partnerIdentity);

    expect(sendOtpSms).toHaveBeenCalledOnce();
    expect(sendOtpSms.mock.calls[0]?.[0]).toBe('+919876543210');
    expect(result).not.toHaveProperty('otp');
    expect(result.maskedDestination).toBe('+91******3210');
  });

  it('does not dispatch an OTP when the job has no recipient phone', async () => {
    setupJob(null);

    await expect(service.generateDeliveryOtp('job-1', partnerIdentity)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(sendOtpSms).not.toHaveBeenCalled();
  });
});
