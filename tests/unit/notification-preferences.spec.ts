import { describe, expect, it } from 'vitest';
import { updateNotificationPreferencesSchema } from '@org/validation';
import {
  classifyNotificationCategory,
  shouldSendPushForPreferences,
} from '../../apps/api/src/notifications/realtime.service';

describe('updateNotificationPreferencesSchema', () => {
  it('accepts valid partial updates', () => {
    expect(updateNotificationPreferencesSchema.parse({ pushEnabled: false })).toEqual({
      pushEnabled: false,
    });
    expect(
      updateNotificationPreferencesSchema.parse({
        orderUpdates: true,
        promotions: false,
        securityAlerts: true,
      }),
    ).toEqual({
      orderUpdates: true,
      promotions: false,
      securityAlerts: true,
    });
  });

  it('rejects non-boolean values', () => {
    expect(
      updateNotificationPreferencesSchema.safeParse({ pushEnabled: 'yes' }).success,
    ).toBe(false);
  });
});

describe('notification push preference filtering', () => {
  it('classifies event types into expected categories', () => {
    expect(classifyNotificationCategory('offer.promo.created')).toBe('promotions');
    expect(classifyNotificationCategory('security.session_revoked')).toBe('securityAlerts');
    expect(classifyNotificationCategory('order.status_updated')).toBe('orderUpdates');
    expect(classifyNotificationCategory('ride.driver_assigned')).toBe('orderUpdates');
    expect(classifyNotificationCategory('system.announcement')).toBe('general');
  });

  it('blocks all push notifications when master switch is disabled', () => {
    const prefs = {
      pushEnabled: false,
      orderUpdates: true,
      promotions: true,
      securityAlerts: true,
    };
    expect(shouldSendPushForPreferences('order.status_updated', prefs)).toBe(false);
    expect(shouldSendPushForPreferences('security.new_login', prefs)).toBe(false);
    expect(shouldSendPushForPreferences('system.announcement', prefs)).toBe(false);
  });

  it('filters pushes by category when master switch is enabled', () => {
    const prefs = {
      pushEnabled: true,
      orderUpdates: true,
      promotions: false,
      securityAlerts: true,
    };
    expect(shouldSendPushForPreferences('order.delivered', prefs)).toBe(true);
    expect(shouldSendPushForPreferences('promo.weekend_sale', prefs)).toBe(false);
    expect(shouldSendPushForPreferences('security.session_revoked', prefs)).toBe(true);
    expect(shouldSendPushForPreferences('system.announcement', prefs)).toBe(true);
  });
});
