import { configureGeocoder, type GeocodedLocation } from '@org/app-core';
import { mobileCustomerApi } from './auth';

export interface CustomerGeocodedLocation {
  id: string;
  displayName: string;
  latitude: number;
  longitude: number;
  city: string;
  state: string;
  postalCode: string;
}

export async function searchCustomerAddresses(query: string): Promise<CustomerGeocodedLocation[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const result = await mobileCustomerApi.request<{ items: CustomerGeocodedLocation[] }>(
    `/locations/search?query=${encodeURIComponent(trimmed)}`,
  );
  return result.items;
}

export async function reverseCustomerAddress(
  latitude: number,
  longitude: number,
): Promise<CustomerGeocodedLocation | null> {
  const result = await mobileCustomerApi.request<{ item: CustomerGeocodedLocation | null }>(
    `/locations/reverse?latitude=${encodeURIComponent(latitude)}&longitude=${encodeURIComponent(longitude)}`,
  );
  return result.item;
}

function toGeocodedLocation(item: CustomerGeocodedLocation): GeocodedLocation {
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

let geocoderRegistered = false;

export function registerCustomerGeocoder(): void {
  if (geocoderRegistered) return;
  configureGeocoder({
    search: async (query, limit = 5) => {
      const items = await searchCustomerAddresses(query);
      return items.slice(0, limit).map(toGeocodedLocation);
    },
    reverse: async (point) => {
      const item = await reverseCustomerAddress(point.latitude, point.longitude);
      return item ? toGeocodedLocation(item) : null;
    },
    forward: async (query) => {
      const items = await searchCustomerAddresses(query);
      return items[0] ? toGeocodedLocation(items[0]) : null;
    },
  });
  geocoderRegistered = true;
}
