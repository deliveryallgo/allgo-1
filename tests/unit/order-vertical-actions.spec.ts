import {
  MERCHANT_VERTICALS,
  ORDER_STATUSES,
  getDetailPanelForVertical,
  getOrderActionsForVertical,
} from '@org/constants';
import { describe, expect, it } from 'vitest';

describe('Slice 4 — Order Vertical Actions & Detail Panel Config', () => {
  it('returns vertical-specific actions for confirmed and preparing orders', () => {
    const foodConfirmed = getOrderActionsForVertical(
      MERCHANT_VERTICALS.FOOD,
      ORDER_STATUSES.CONFIRMED,
    );
    expect(foodConfirmed.map((a) => a.nextStatus)).toEqual([
      ORDER_STATUSES.MERCHANT_ACCEPTED,
      ORDER_STATUSES.CANCELLED,
    ]);
    expect(foodConfirmed[0].label).toBe('Accept Order');

    const groceryConfirmed = getOrderActionsForVertical(
      MERCHANT_VERTICALS.GROCERY,
      ORDER_STATUSES.CONFIRMED,
    );
    expect(groceryConfirmed[0].label).toBe('Accept & Pick');

    const laundryPickedUp = getOrderActionsForVertical(MERCHANT_VERTICALS.LAUNDRY, 'picked_up');
    expect(laundryPickedUp.map((a) => a.label)).toEqual(['Record Intake Weight']);

    const parcelAccepted = getOrderActionsForVertical(
      MERCHANT_VERTICALS.PARCEL,
      ORDER_STATUSES.MERCHANT_ACCEPTED,
    );
    expect(parcelAccepted.map((a) => a.label)).toEqual(['Weigh & Label']);

    // Terminal statuses have zero actions
    expect(getOrderActionsForVertical(MERCHANT_VERTICALS.FOOD, ORDER_STATUSES.DELIVERED)).toEqual(
      [],
    );
    expect(
      getOrderActionsForVertical(MERCHANT_VERTICALS.GROCERY, ORDER_STATUSES.CANCELLED),
    ).toEqual([]);
  });

  it('provides schema-driven detail panel metadata for every vertical', () => {
    const foodPanel = getDetailPanelForVertical(MERCHANT_VERTICALS.FOOD);
    expect(foodPanel.title).toBe('Kitchen Prep Time');
    expect(foodPanel.ticketSheetTitle).toBe('KOT');
    expect(foodPanel.fields[0].key).toBe('estimatedPrepMinutes');

    const groceryPanel = getDetailPanelForVertical(MERCHANT_VERTICALS.GROCERY);
    expect(groceryPanel.title).toBe('Picking & Packing');
    expect(groceryPanel.ticketSheetTitle).toBe('Packing Slip');

    const laundryPanel = getDetailPanelForVertical(MERCHANT_VERTICALS.LAUNDRY);
    expect(laundryPanel.fields.map((f) => f.key)).toEqual(['actualWeightKg', 'garmentTagCode']);

    const parcelPanel = getDetailPanelForVertical(MERCHANT_VERTICALS.PARCEL);
    expect(parcelPanel.ticketSheetTitle).toBe('Dispatch Slip');
  });
});
