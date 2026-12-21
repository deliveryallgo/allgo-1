import type { GeoPoint } from '@org/types';

export interface GeolocationProvider {
  getCurrentPosition(): Promise<GeoPoint>;
}

export interface GeolocationState {
  location: GeoPoint | null;
  isLocating: boolean;
  error: string | null;
}

export interface GeocodedLocation {
  latitude: number;
  longitude: number;
  displayName: string;
  addressLine1?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}

export interface GeocoderAdapter {
  search?: (query: string, limit?: number) => Promise<GeocodedLocation[]>;
  reverse?: (point: GeoPoint) => Promise<GeocodedLocation | null>;
  forward?: (query: string) => Promise<GeocodedLocation | null>;
}

let configuredGeocoder: GeocoderAdapter | null = null;

/**
 * Registers a licensed geocoding adapter (e.g., server `/locations/*` proxy).
 * Pass `null` to reset (primarily for tests).
 */
export function configureGeocoder(adapter: GeocoderAdapter | null): void {
  configuredGeocoder = adapter;
}

export function getConfiguredGeocoder(): GeocoderAdapter | null {
  return configuredGeocoder;
}

interface ApiLocationItem {
  id?: string;
  displayName: string;
  latitude: number;
  longitude: number;
  city?: string;
  state?: string;
  postalCode?: string;
}

function mapApiLocationItem(item: ApiLocationItem): GeocodedLocation {
  return {
    latitude: item.latitude,
    longitude: item.longitude,
    displayName: item.displayName,
    addressLine1: item.displayName,
    city: item.city || undefined,
    state: item.state || undefined,
    postalCode: item.postalCode || undefined,
  };
}

/**
 * Registers the shared backend `/locations/search` and `/locations/reverse` proxy
 * as the active geocoder adapter for any mobile or web app.
 */
export function registerApiGeocoder(api: {
  request<T>(path: string, init?: RequestInit): Promise<T>;
}): void {
  configureGeocoder({
    search: async (query, limit = 5) => {
      const trimmed = query.trim();
      if (trimmed.length < 2) return [];
      const res = await api.request<{ items: ApiLocationItem[] }>(
        `/locations/search?query=${encodeURIComponent(trimmed)}`,
      );
      return (res.items ?? []).slice(0, limit).map(mapApiLocationItem);
    },
    reverse: async (point) => {
      const res = await api.request<{ item: ApiLocationItem | null }>(
        `/locations/reverse?latitude=${encodeURIComponent(point.latitude)}&longitude=${encodeURIComponent(point.longitude)}`,
      );
      return res.item ? mapApiLocationItem(res.item) : null;
    },
    forward: async (query) => {
      const trimmed = query.trim();
      if (trimmed.length < 2) return null;
      const res = await api.request<{ items: ApiLocationItem[] }>(
        `/locations/search?query=${encodeURIComponent(trimmed)}`,
      );
      const first = res.items?.[0];
      return first ? mapApiLocationItem(first) : null;
    },
  });
}

function isProductionRuntime(): boolean {
  return typeof process !== 'undefined' && process.env?.['NODE_ENV'] === 'production';
}

function assertNominatimAllowed(): void {
  if (configuredGeocoder) {
    throw new Error(
      'Direct Nominatim geocoding cannot be used while a licensed geocoder adapter is configured.',
    );
  }
  if (isProductionRuntime()) {
    throw new Error(
      'Direct Nominatim geocoding is forbidden in production. Configure a licensed geocoder via configureGeocoder().',
    );
  }
}

interface NominatimAddress {
  house_number?: string;
  road?: string;
  neighbourhood?: string;
  suburb?: string;
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  county?: string;
  state?: string;
  postcode?: string;
  country?: string;
}

interface NominatimResult {
  lat?: string;
  lon?: string;
  display_name?: string;
  address?: NominatimAddress;
}

function parseNominatimResult(row?: NominatimResult | null): GeocodedLocation | null {
  if (!row) return null;
  const latitude = Number(row.lat);
  const longitude = Number(row.lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return null;
  }
  const addr = row.address;
  const streetParts = [addr?.house_number, addr?.road, addr?.neighbourhood, addr?.suburb].filter(
    Boolean,
  );
  const city =
    addr?.city || addr?.town || addr?.village || addr?.municipality || addr?.county || undefined;

  return {
    latitude,
    longitude,
    displayName: row.display_name || `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`,
    addressLine1: streetParts.length > 0 ? streetParts.join(', ') : undefined,
    city,
    state: addr?.state || undefined,
    postalCode: addr?.postcode || undefined,
    country: addr?.country || undefined,
  };
}

export function isValidGeoPoint(lat?: number | null, lng?: number | null): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    (lat !== 0 || lng !== 0)
  );
}

export async function geocodeAddress(query: string): Promise<GeocodedLocation | null> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return null;
  if (configuredGeocoder) {
    if (configuredGeocoder.forward) {
      try {
        return await configuredGeocoder.forward(trimmed);
      } catch {
        return null;
      }
    }
    if (configuredGeocoder.search) {
      try {
        const items = await configuredGeocoder.search(trimmed, 1);
        return items[0] ?? null;
      } catch {
        return null;
      }
    }
    throw new Error('Configured geocoder adapter does not implement forward or search.');
  }
  assertNominatimAllowed();
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=1&q=${encodeURIComponent(trimmed)}`,
      { headers: { Accept: 'application/json' } },
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as NominatimResult[];
    return parseNominatimResult(rows[0]);
  } catch {
    return null;
  }
}

export async function reverseGeocode(point: GeoPoint): Promise<GeocodedLocation | null> {
  if (!isValidGeoPoint(point.latitude, point.longitude)) return null;
  if (configuredGeocoder) {
    if (!configuredGeocoder.reverse) {
      throw new Error('Configured geocoder adapter does not implement reverse geocoding.');
    }
    try {
      return await configuredGeocoder.reverse(point);
    } catch {
      return null;
    }
  }
  assertNominatimAllowed();
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&addressdetails=1&lat=${encodeURIComponent(String(point.latitude))}&lon=${encodeURIComponent(String(point.longitude))}`,
      { headers: { Accept: 'application/json' } },
    );
    if (!res.ok) return null;
    const row = (await res.json()) as NominatimResult;
    return parseNominatimResult(row);
  } catch {
    return null;
  }
}

export async function resolveCoordinatesFromAddress(parts: {
  addressLine1?: string;
  city?: string;
  state?: string;
  postalCode?: string;
}): Promise<GeocodedLocation | null> {
  const full = [parts.addressLine1, parts.city, parts.state, parts.postalCode]
    .map((v) => v?.trim())
    .filter(Boolean)
    .join(', ');
  if (full) {
    const exact = await geocodeAddress(full);
    if (exact) return exact;
  }
  const cityState = [parts.city, parts.state]
    .map((v) => v?.trim())
    .filter(Boolean)
    .join(', ');
  if (cityState && cityState !== full) {
    const fallback = await geocodeAddress(cityState);
    if (fallback) return fallback;
  }
  if (parts.city?.trim() && parts.city.trim() !== cityState) {
    return geocodeAddress(parts.city.trim());
  }
  return null;
}

interface BrowserGeolocation {
  getCurrentPosition(
    success: (pos: { coords: { latitude: number; longitude: number } }) => void,
    error?: () => void,
    options?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
  ): void;
}

type DevicePositionProvider = (timeoutMs?: number) => Promise<GeoPoint | null>;

let configuredDevicePositionProvider: DevicePositionProvider | null = null;

/**
 * Registers a platform-specific native GPS provider (e.g. `expo-location` on React Native)
 * so `@org/app-core` stays free of Expo/native imports on Next.js web apps.
 */
export function configureDevicePositionProvider(provider: DevicePositionProvider | null): void {
  configuredDevicePositionProvider = provider;
}

export async function getCurrentDevicePosition(timeoutMs = 10_000): Promise<GeoPoint | null> {
  if (configuredDevicePositionProvider) {
    try {
      const point = await configuredDevicePositionProvider(timeoutMs);
      if (point && isValidGeoPoint(point.latitude, point.longitude)) {
        return point;
      }
    } catch {
      // Fall through to browser geolocation
    }
  }

  return new Promise((resolve) => {
    const geo =
      typeof navigator !== 'undefined'
        ? (navigator as unknown as { geolocation?: BrowserGeolocation }).geolocation
        : undefined;
    if (!geo || typeof geo.getCurrentPosition !== 'function') {
      resolve(null);
      return;
    }
    geo.getCurrentPosition(
      (pos) => {
        const latitude = pos.coords.latitude;
        const longitude = pos.coords.longitude;
        if (isValidGeoPoint(latitude, longitude)) {
          resolve({ latitude, longitude });
        } else {
          resolve(null);
        }
      },
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60_000 },
    );
  });
}

export async function detectCurrentLocation(): Promise<GeocodedLocation | null> {
  const pos = await getCurrentDevicePosition();
  if (!pos) return null;
  const reversed = await reverseGeocode(pos);
  if (reversed) return reversed;
  return {
    latitude: pos.latitude,
    longitude: pos.longitude,
    displayName: `${pos.latitude.toFixed(5)}, ${pos.longitude.toFixed(5)}`,
  };
}

export async function searchAddressSuggestions(
  query: string,
  limit = 5,
): Promise<GeocodedLocation[]> {
  const trimmed = query.trim();
  const safeLimit = Math.min(8, Math.max(1, limit));
  if (configuredGeocoder) {
    if (trimmed.length < 2) return [];
    if (!configuredGeocoder.search) {
      throw new Error('Configured geocoder adapter does not implement address search.');
    }
    const items = await configuredGeocoder.search(trimmed, safeLimit);
    return items.slice(0, safeLimit);
  }
  if (trimmed.length < 3) return [];
  assertNominatimAllowed();
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=${safeLimit}&q=${encodeURIComponent(trimmed)}`,
      { headers: { Accept: 'application/json' } },
    );
    if (!res.ok) return [];
    const rows = (await res.json()) as NominatimResult[];
    return rows
      .map((row) => parseNominatimResult(row))
      .filter((item): item is GeocodedLocation => item !== null);
  } catch {
    return [];
  }
}
