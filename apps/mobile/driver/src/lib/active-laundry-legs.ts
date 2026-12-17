import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export type LaundryLegType = 'pickup' | 'delivery';

export interface TrackedLaundryLeg {
  bookingId: string;
  leg: LaundryLegType;
  storeName?: string | null;
  storeAddress?: string | null;
  storeLatitude?: number | null;
  storeLongitude?: number | null;
  acceptedAt: string;
}

const STORAGE_KEY = 'allgo_driver_active_laundry_legs_v1';

async function readRaw(): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return typeof globalThis.localStorage !== 'undefined'
        ? globalThis.localStorage.getItem(STORAGE_KEY)
        : null;
    } catch {
      return null;
    }
  }
  try {
    return await SecureStore.getItemAsync(STORAGE_KEY);
  } catch {
    return null;
  }
}

async function writeRaw(value: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      if (typeof globalThis.localStorage !== 'undefined') {
        globalThis.localStorage.setItem(STORAGE_KEY, value);
      }
    } catch {
      // ignore storage errors
    }
    return;
  }
  try {
    await SecureStore.setItemAsync(STORAGE_KEY, value);
  } catch {
    // ignore SecureStore errors
  }
}

export async function getTrackedLaundryLegs(): Promise<TrackedLaundryLeg[]> {
  const raw = await readRaw();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as TrackedLaundryLeg[]) : [];
  } catch {
    return [];
  }
}

export async function trackLaundryLeg(entry: TrackedLaundryLeg): Promise<void> {
  const existing = await getTrackedLaundryLegs();
  const filtered = existing.filter(
    (item) => !(item.bookingId === entry.bookingId && item.leg === entry.leg),
  );
  await writeRaw(JSON.stringify([entry, ...filtered]));
}

export async function untrackLaundryLeg(bookingId: string, leg?: LaundryLegType): Promise<void> {
  const existing = await getTrackedLaundryLegs();
  const next = existing.filter((item) =>
    leg ? !(item.bookingId === bookingId && item.leg === leg) : item.bookingId !== bookingId,
  );
  await writeRaw(JSON.stringify(next));
}
