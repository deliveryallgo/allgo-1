import { Platform } from 'react-native';
import * as Location from 'expo-location';
import { getCurrentDevicePosition, isValidGeoPoint } from '@org/app-core';
import type { GeoPoint } from '@org/types';
import { reverseCustomerAddress } from './geocoder';

export interface DetectedCustomerLocation {
  latitude: number;
  longitude: number;
  displayName: string;
  city?: string;
  state?: string;
  postalCode?: string;
}

/**
 * Reads the device's current GPS coordinates using `expo-location` on native platforms,
 * falling back safely to browser geolocation on web or returning `null` if permissions
 * are denied or location services are unavailable.
 */
export async function getCustomerCurrentCoordinates(): Promise<GeoPoint | null> {
  if (Platform.OS === 'web') {
    return getCurrentDevicePosition();
  }

  try {
    if (typeof Location.requestForegroundPermissionsAsync !== 'function') {
      return getCurrentDevicePosition();
    }

    const permission = await Location.requestForegroundPermissionsAsync();
    if (permission.status !== 'granted') {
      return null;
    }

    try {
      const current = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const { latitude, longitude } = current.coords;
      if (isValidGeoPoint(latitude, longitude)) {
        return { latitude, longitude };
      }
    } catch {
      // Fall back to last known position when a fresh GPS fix fails or times out.
    }

    if (typeof Location.getLastKnownPositionAsync === 'function') {
      const lastKnown = await Location.getLastKnownPositionAsync();
      if (
        lastKnown &&
        isValidGeoPoint(lastKnown.coords.latitude, lastKnown.coords.longitude)
      ) {
        return {
          latitude: lastKnown.coords.latitude,
          longitude: lastKnown.coords.longitude,
        };
      }
    }
  } catch {
    return getCurrentDevicePosition();
  }

  return null;
}

/**
 * Detects the customer's current coordinates and reverse-geocodes them through
 * the licensed server geocoder, falling back to formatted coordinates if needed.
 */
export async function detectCustomerCurrentLocation(): Promise<DetectedCustomerLocation | null> {
  const point = await getCustomerCurrentCoordinates();
  if (!point) return null;

  try {
    const resolved = await reverseCustomerAddress(point.latitude, point.longitude);
    if (resolved) {
      return {
        latitude: resolved.latitude,
        longitude: resolved.longitude,
        displayName: resolved.displayName,
        city: resolved.city || undefined,
        state: resolved.state || undefined,
        postalCode: resolved.postalCode || undefined,
      };
    }
  } catch {
    // Fall back to coordinate summary when reverse geocoding fails.
  }

  return {
    latitude: point.latitude,
    longitude: point.longitude,
    displayName: `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`,
  };
}
