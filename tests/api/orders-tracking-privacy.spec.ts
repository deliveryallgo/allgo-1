import { DELIVERY_JOB_STATUSES, ORDER_STATUSES } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrdersService } from '../../apps/api/src/orders/orders.service';

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
}));

vi.mock('@org/database', async () => {
  const actual = await vi.importActual<typeof import('@org/database')>('@org/database');
  return {
    ...actual,
    getDb: () => mockDb,
  };
});

function makeMerchantIdentity(): AuthenticatedIdentity {
  return {
    userId: 'user-merch-1',
    email: 'merch@allgo.test',
    name: 'Merchant One',
    role: 'merchant',
    platformPermissions: [],
    appAccess: [],
    customerProfile: null,
    merchantMemberships: [
      {
        merchantAccountId: 'merch-1',
        storeId: null,
        brandId: null,
        role: 'business_owner',
        status: 'active',
        verificationStatus: 'approved',
        permissions: ['orders:read'],
      },
    ],
    mobilityPartner: null,
  };
}

function makeCustomerIdentity(): AuthenticatedIdentity {
  return {
    userId: 'user-cust-1',
    email: 'cust@allgo.test',
    name: 'Customer One',
    role: 'customer',
    platformPermissions: [],
    appAccess: [],
    customerProfile: { id: 'cust-1' },
    merchantMemberships: [],
    mobilityPartner: null,
  };
}

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.innerJoin = vi.fn().mockReturnValue(chain);
  chain.leftJoin = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.orderBy = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  chain.then = (resolve: (val: unknown[]) => void) => Promise.resolve(rows).then(resolve);
  return chain;
}

describe('OrdersService.getOrderTrackingDetail privacy (#12)', () => {
  let service: OrdersService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new OrdersService({} as never, {} as never);
  });

  const order = {
    id: 'order-1',
    customerId: 'cust-1',
    storeId: 'store-1',
    merchantAccountId: 'merch-1',
    bundleId: null,
    status: ORDER_STATUSES.OUT_FOR_DELIVERY,
  };
  const job = {
    id: 'job-1',
    partnerId: 'partner-1',
    status: DELIVERY_JOB_STATUSES.PICKED_UP,
    pickedUpAt: new Date(),
    deliveredAt: null,
    rideHandoffEligible: false,
    rideHandoffExpiresAt: null,
  };
  const partnerRow = {
    id: 'partner-1',
    name: 'Driver One',
    phone: '+919999999999',
    latitude: 12.9716,
    longitude: 77.5946,
    lastHeartbeatAt: new Date(),
  };
  const vehicleRow = {
    vehicleType: 'bike',
    registrationNumber: 'KA01AB1234',
  };

  it('omits driver phone, exact GPS coordinates, and vehicle registration for merchants', async () => {
    mockDb.select
      .mockReturnValueOnce(makeSelectChain([order]))
      .mockReturnValueOnce(makeSelectChain([]))
      .mockReturnValueOnce(makeSelectChain([]))
      .mockReturnValueOnce(makeSelectChain([job]))
      .mockReturnValueOnce(makeSelectChain([partnerRow]))
      .mockReturnValueOnce(makeSelectChain([vehicleRow]));

    const result = await service.getOrderTrackingDetail(makeMerchantIdentity(), 'order-1');

    expect(result.driver).toBeDefined();
    expect(result.driver?.id).toBe('partner-1');
    expect(result.driver?.name).toBe('Driver One');
    expect(result.driver?.vehicleType).toBe('bike');
    expect(result.driver).not.toHaveProperty('phone');
    expect(result.driver).not.toHaveProperty('vehicleNumber');
    expect(result.driver).not.toHaveProperty('latitude');
    expect(result.driver).not.toHaveProperty('longitude');
  });

  it('includes driver phone, GPS coordinates, and vehicle registration for the owning customer', async () => {
    mockDb.select
      .mockReturnValueOnce(makeSelectChain([order]))
      .mockReturnValueOnce(makeSelectChain([]))
      .mockReturnValueOnce(makeSelectChain([]))
      .mockReturnValueOnce(makeSelectChain([job]))
      .mockReturnValueOnce(makeSelectChain([partnerRow]))
      .mockReturnValueOnce(makeSelectChain([vehicleRow]));

    const result = await service.getOrderTrackingDetail(makeCustomerIdentity(), 'order-1');

    expect(result.driver).toMatchObject({
      id: 'partner-1',
      name: 'Driver One',
      phone: '+919999999999',
      vehicleType: 'bike',
      vehicleNumber: 'KA01AB1234',
      latitude: 12.9716,
      longitude: 77.5946,
    });
  });
});
