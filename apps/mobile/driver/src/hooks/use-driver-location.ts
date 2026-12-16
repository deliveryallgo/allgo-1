import { useEffect, useState } from 'react';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { mobileDriverApi } from '../lib/auth';

export type DriverLocationStatus = 'idle' | 'tracking' | 'permission_denied' | 'error';

export interface UseDriverLocationResult {
  locationStatus: DriverLocationStatus;
  accuracy: number | null;
  lastUpdatedAt: Date | null;
}

const BACKGROUND_LOCATION_TASK = 'allgo-driver-background-location';

TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(
  BACKGROUND_LOCATION_TASK,
  async ({ data, error }) => {
    if (error) return;
    const latest = data?.locations?.[data.locations.length - 1];
    if (!latest) return;

    try {
      await mobileDriverApi.request('/partners/location', {
        method: 'POST',
        body: JSON.stringify({
          latitude: latest.coords.latitude,
          longitude: latest.coords.longitude,
        }),
      });
    } catch {
      // Background task failures are non-fatal; foreground watcher reports status.
    }
  },
);

async function stopBackgroundUpdates() {
  try {
    const started = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    if (started) {
      await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    }
  } catch {
    // Ignore cleanup errors when task is not registered or platform is unsupported.
  }
}

/**
 * Tracks the driver's foreground and background GPS position while online
 * and posts `{ latitude, longitude }` to `POST /partners/location`.
 */
export function useDriverLocation(isOnline: boolean): UseDriverLocationResult {
  const [locationStatus, setLocationStatus] = useState<DriverLocationStatus>('idle');
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);

  useEffect(() => {
    if (!isOnline) {
      setLocationStatus('idle');
      setAccuracy(null);
      void stopBackgroundUpdates();
      return;
    }

    let cancelled = false;
    let subscription: Location.LocationSubscription | null = null;

    const startTracking = async () => {
      const fg = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;

      if (fg.status !== 'granted') {
        setLocationStatus('permission_denied');
        return;
      }

      try {
        subscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            timeInterval: 10_000,
            distanceInterval: 15,
          },
          async (loc) => {
            if (cancelled) return;
            setAccuracy(loc.coords.accuracy ?? null);
            try {
              await mobileDriverApi.request('/partners/location', {
                method: 'POST',
                body: JSON.stringify({
                  latitude: loc.coords.latitude,
                  longitude: loc.coords.longitude,
                }),
              });
              if (cancelled) return;
              setLocationStatus('tracking');
              setLastUpdatedAt(new Date());
            } catch {
              if (cancelled) return;
              setLocationStatus('error');
            }
          },
        );
      } catch {
        if (!cancelled) {
          setLocationStatus('error');
        }
        return;
      }

      if (cancelled) {
        subscription.remove();
        return;
      }

      const bg = await Location.requestBackgroundPermissionsAsync();
      if (cancelled || bg.status !== 'granted') return;

      try {
        const started = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
        if (!started && !cancelled) {
          await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
            accuracy: Location.Accuracy.Balanced,
            timeInterval: 15_000,
            distanceInterval: 25,
            foregroundService: {
              notificationTitle: 'AllGo Driver',
              notificationBody: 'Tracking your location while online',
            },
          });
        }
      } catch {
        // Background updates may be unavailable on web or restricted devices.
      }
    };

    void startTracking();

    return () => {
      cancelled = true;
      subscription?.remove();
      void stopBackgroundUpdates();
    };
  }, [isOnline]);

  return { locationStatus, accuracy, lastUpdatedAt };
}
