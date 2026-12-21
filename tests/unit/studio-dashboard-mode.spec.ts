import {
  MERCHANT_VERTICALS,
  buildModeKpiItems,
  getModeQuickActions,
  resolveActiveDashboardMode,
} from '@org/constants';
import { describe, expect, it } from 'vitest';

describe('Slice 3 — Studio Dashboard Mode Helpers', () => {
  it('locks single-vertical stores and single-scope staff to their dedicated mode', () => {
    expect(resolveActiveDashboardMode([], 'all')).toBeNull();

    // Even if user prefers 'all', a single accessible vertical never shows the common dashboard
    expect(resolveActiveDashboardMode([MERCHANT_VERTICALS.FOOD], 'all')).toBe(
      MERCHANT_VERTICALS.FOOD,
    );
    expect(
      resolveActiveDashboardMode([MERCHANT_VERTICALS.LAUNDRY], MERCHANT_VERTICALS.GROCERY),
    ).toBe(MERCHANT_VERTICALS.LAUNDRY);
  });

  it('defaults multi-vertical stores to all and honors only accessible preferred modes', () => {
    const both = [MERCHANT_VERTICALS.FOOD, MERCHANT_VERTICALS.GROCERY];
    expect(resolveActiveDashboardMode(both, null)).toBe('all');
    expect(resolveActiveDashboardMode(both, MERCHANT_VERTICALS.GROCERY)).toBe(
      MERCHANT_VERTICALS.GROCERY,
    );
    expect(resolveActiveDashboardMode(both, MERCHANT_VERTICALS.PARCEL)).toBe('all');
  });

  it('builds mode-specific KPI items from the vertical registry', () => {
    const allItems = buildModeKpiItems('all', {
      total_orders: 10,
      new_orders: 3,
      preparing_orders: 4,
      revenue_today: 1250.4,
    });
    expect(allItems.map((i) => i.label)).toEqual([
      'Total Orders',
      'Pending',
      'In Progress',
      'Revenue',
    ]);
    expect(allItems[3].value).toBe('₹1250');

    const laundryItems = buildModeKpiItems(MERCHANT_VERTICALS.LAUNDRY, {
      pending_intake: 2,
      washing_count: 5,
      ready_for_drop: 1,
      revenue_today: 800,
    });
    expect(laundryItems.map((i) => i.label)).toEqual([
      'Pending Intake',
      'In Processing',
      'Ready',
      'Revenue',
    ]);
    expect(laundryItems[1].value).toBe('5');

    const foodItems = buildModeKpiItems(MERCHANT_VERTICALS.FOOD, {
      new_orders: 4,
      preparing_orders: 2,
      ready_orders: 1,
      revenue_today: 2400,
    });
    expect(foodItems.map((i) => i.label)).toEqual(['New Orders', 'Preparing', 'Ready', 'Revenue']);

    const parcelItems = buildModeKpiItems(MERCHANT_VERTICALS.PARCEL, {
      pending_dropoffs: 3,
      dispatched_today: 7,
      ready_orders: 2,
      revenue_today: 500,
    });
    expect(parcelItems.map((i) => i.label)).toEqual([
      'Drop-offs',
      'Dispatched',
      'Ready',
      'Revenue',
    ]);
  });

  it('returns valid mode-specific quick actions for every mode', () => {
    expect(getModeQuickActions('all').length).toBeGreaterThan(0);
    expect(getModeQuickActions(MERCHANT_VERTICALS.LAUNDRY).map((a) => a.route)).toContain(
      '/laundry',
    );
    expect(getModeQuickActions(MERCHANT_VERTICALS.PARCEL).map((a) => a.route)).toContain(
      '/verification',
    );
  });
});
