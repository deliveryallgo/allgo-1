import { useEffect, useState } from 'react';
import { getCurrentDevicePosition } from '@org/app-core';
import { mobileDriverApi } from '../lib/auth';

export type DriverLocationStatus = 'idle' | 'tracking' | 'permission_denied' | 'error';

export interface UseDriverLocationResult {
  locationStatus: DriverLocationStatus;
  lastUpdatedAt: Date | null;
}

const LOCATION_POLL_INTERVAL_MS = 15_000;

/**
 * Polls the device's foreground GPS position while the driver is online and
 * posts `{ latitude, longitude }` to `POST /partners/location` every 15s.
 *
 * Note: Background location tracking requires `expo-location` + `expo-task-manager`,
 * which are not installed in this app.
 */
export function useDriverLocation(isOnline: boolean): UseDriverLocationResult {
  const [locationStatus, setLocationStatus] = useState<DriverLocationStatus>('idle');
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);

  useEffect(() => {
    if (!isOnline) {
      setLocationStatus('idle');
      return;
    }

    let cancelled = false;

    const reportLocation = async () => {
      const pos = await getCurrentDevicePosition();
      if (cancelled) return;

      if (!pos) {
        setLocationStatus('permission_denied');
        return;
      }

      try {
        await mobileDriverApi.request('/partners/location', {
          method: 'POST',
          body: JSON.stringify({
            latitude: pos.latitude,
            longitude: pos.longitude,
          }),
        });
        if (cancelled) return;
        setLocationStatus('tracking');
        setLastUpdatedAt(new Date());
      } catch {
        if (cancelled) return;
        setLocationStatus('error');
      }
    };

    void reportLocation();
    const intervalId = setInterval(() => {
      void reportLocation();
    }, LOCATION_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [isOnline]);

  return { locationStatus, lastUpdatedAt };
}
