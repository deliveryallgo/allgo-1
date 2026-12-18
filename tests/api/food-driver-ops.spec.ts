import { DELIVERY_JOB_STATUSES } from '@org/constants';
import * as database from '@org/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PartnersService } from '../../apps/api/src/partners/partners.service';

describe('Driver Food Ops (Active Delivery Food Details & COD Ledger)', () => {
  const partnerIdentity = {
    userId: 'user-partner-1',
    mobilityPartner: {
      id: 'partner-1',
      verificationStatus: 'approved',
    },
  } as never;

  const nonPartnerIdentity = {
    userId: 'user-1',
    mobilityPartner: null,
  } as never;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('enriches active delivery jobs with COD collect amount, tip, cutlery, and recipient info', async () => {
    let selectIdx = 0;
    vi.spyOn(database, 'getDb').mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => {
            const idx = selectIdx++;
            if (idx === 0) {
              return {
                orderBy: () => ({
                  limit: async () => [
                    {
                      id: 'job-active-cod',
                      orderId: 'ord-1',
                      status: DELIVERY_JOB_STATUSES.PICKED_UP,
                    },
                    {
                      id: 'job-delivered',
                      orderId: 'ord-2',
                      status: DELIVERY_JOB_STATUSES.DELIVERED,
                    },
                  ],
                }),
              };
            }
            return Promise.resolve([
              {
                id: 'ord-1',
                orderNumber: 'ORD-3001',
                paymentMethod: 'cod',
                totalAmount: '420.50',
                deliveryTip: '30.00',
                cutleryRequested: false,
                deliveryInstructions: ['Leave at door', "Don't ring bell"],
                recipientName: 'Rohan Mehta',
                recipientPhone: '+919988776655',
              },
            ]);
          },
        }),
      }),
    } as never);

    const service = new PartnersService({ emitToUser: vi.fn() } as never);
    const active = await service.listActiveDeliveries(partnerIdentity);

    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      id: 'job-active-cod',
      orderNumber: 'ORD-3001',
      paymentMethod: 'cod',
      codCollectAmount: 420.5,
      deliveryTip: '30.00',
      cutleryRequested: false,
      deliveryInstructions: ['Leave at door', "Don't ring bell"],
      recipientName: 'Rohan Mehta',
      recipientPhone: '+919988776655',
    });
  });

  it('calculates COD cash-in-hand ledger, limitExceeded threshold, and non-partner fallback', async () => {
    const service = new PartnersService({ emitToUser: vi.fn() } as never);

    const emptyLedger = await service.getCodLedger(nonPartnerIdentity);
    expect(emptyLedger).toEqual({
      floatingCashAmount: 0,
      floatingCashLimit: 5000,
      limitExceeded: false,
      deliveredCodOrdersCount: 0,
      recentCodOrders: [],
      currency: 'INR',
    });

    vi.spyOn(database, 'getDb').mockReturnValueOnce({
      select: () => ({
        from: () => ({
          innerJoin: () => ({
            where: () => ({
              orderBy: () => ({
                limit: async () => [
                  {
                    orderId: 'ord-10',
                    orderNumber: 'ORD-10',
                    totalAmount: '3200.00',
                    deliveredAt: new Date('2026-12-18T09:00:00.000Z'),
                  },
                  {
                    orderId: 'ord-11',
                    orderNumber: 'ORD-11',
                    totalAmount: '2150.50',
                    deliveredAt: new Date('2026-12-18T11:00:00.000Z'),
                  },
                ],
              }),
            }),
          }),
        }),
      }),
    } as never);

    const ledger = await service.getCodLedger(partnerIdentity);
    expect(ledger).toEqual({
      floatingCashAmount: 5350.5,
      floatingCashLimit: 5000,
      limitExceeded: true,
      deliveredCodOrdersCount: 2,
      recentCodOrders: [
        {
          orderId: 'ord-10',
          orderNumber: 'ORD-10',
          totalAmount: 3200,
          deliveredAt: '2026-12-18T09:00:00.000Z',
        },
        {
          orderId: 'ord-11',
          orderNumber: 'ORD-11',
          totalAmount: 2150.5,
          deliveredAt: '2026-12-18T11:00:00.000Z',
        },
      ],
      currency: 'INR',
    });
  });
});
