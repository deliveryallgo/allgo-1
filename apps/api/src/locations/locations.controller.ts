import { Controller, Get, Query, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { getServerEnv } from '@org/env';
import { z } from 'zod';
import { AuthGuard } from '../common/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';

const searchSchema = z.object({ query: z.string().trim().min(2).max(200) });
const reverseSchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
});

interface GoogleAddressComponent {
  long_name?: string;
  types?: string[];
}

interface GoogleGeocodeResult {
  formatted_address?: string;
  geometry?: { location?: { lat?: number; lng?: number } };
  address_components?: GoogleAddressComponent[];
  place_id?: string;
}

interface GoogleGeocodeResponse {
  status?: string;
  results?: GoogleGeocodeResult[];
}

interface NominatimAddress {
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  county?: string;
  state_district?: string;
  state?: string;
  postcode?: string;
}

interface NominatimResult {
  place_id?: number | string;
  lat?: string;
  lon?: string;
  display_name?: string;
  address?: NominatimAddress;
  error?: string;
}

export interface MappedLocationResult {
  id: string;
  displayName: string;
  latitude: number;
  longitude: number;
  city: string;
  state: string;
  postalCode: string;
}

const NOMINATIM_USER_AGENT = 'AllGoPlatform/1.0 (https://allgo.app)';
const NOMINATIM_TIMEOUT_MS = 10_000;
const NOMINATIM_RATE_INTERVAL_MS = 1_000;
const NOMINATIM_CACHE_TTL_MS = 5 * 60 * 1_000;
const NOMINATIM_CACHE_MAX_ENTRIES = 200;

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const nominatimCache = new Map<
  string,
  CacheEntry<MappedLocationResult[] | MappedLocationResult | null>
>();
let nominatimQueue: Promise<void> = Promise.resolve();
let lastNominatimRequestAt = 0;

function getCachedNominatim<T extends MappedLocationResult[] | MappedLocationResult | null>(
  key: string,
): T | undefined {
  const entry = nominatimCache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    nominatimCache.delete(key);
    return undefined;
  }
  nominatimCache.delete(key);
  nominatimCache.set(key, entry);
  return entry.value as T;
}

function setCachedNominatim(
  key: string,
  value: MappedLocationResult[] | MappedLocationResult | null,
): void {
  if (nominatimCache.has(key)) {
    nominatimCache.delete(key);
  }
  while (nominatimCache.size >= NOMINATIM_CACHE_MAX_ENTRIES) {
    const oldestKey = nominatimCache.keys().next().value;
    if (oldestKey === undefined) break;
    nominatimCache.delete(oldestKey);
  }
  nominatimCache.set(key, {
    expiresAt: Date.now() + NOMINATIM_CACHE_TTL_MS,
    value,
  });
}

async function waitForNominatimRateSlot(): Promise<void> {
  const previous = nominatimQueue;
  let release!: () => void;
  nominatimQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    const waitMs = Math.max(0, lastNominatimRequestAt + NOMINATIM_RATE_INTERVAL_MS - Date.now());
    if (waitMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
    }
    lastNominatimRequestAt = Date.now();
  } finally {
    release();
  }
}

function mapResult(result: GoogleGeocodeResult): MappedLocationResult | null {
  const location = result.geometry?.location;
  if (typeof location?.lat !== 'number' || typeof location.lng !== 'number') return null;
  const component = (type: string) =>
    result.address_components?.find((entry) => entry.types?.includes(type))?.long_name;
  return {
    id: result.place_id ?? `${location.lat},${location.lng}`,
    displayName: result.formatted_address ?? '',
    latitude: location.lat,
    longitude: location.lng,
    city: component('locality') ?? component('administrative_area_level_2') ?? '',
    state: component('administrative_area_level_1') ?? '',
    postalCode: component('postal_code') ?? '',
  };
}

function mapNominatimResult(result: NominatimResult): MappedLocationResult | null {
  if (result.error) return null;
  const latitude = result.lat !== undefined ? Number(result.lat) : Number.NaN;
  const longitude = result.lon !== undefined ? Number(result.lon) : Number.NaN;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const addr = result.address;
  return {
    id: result.place_id !== undefined ? String(result.place_id) : `${latitude},${longitude}`,
    displayName: result.display_name ?? '',
    latitude,
    longitude,
    city:
      addr?.city ??
      addr?.town ??
      addr?.village ??
      addr?.municipality ??
      addr?.county ??
      addr?.state_district ??
      '',
    state: addr?.state ?? '',
    postalCode: addr?.postcode ?? '',
  };
}

@ApiTags('Locations')
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
@Controller('locations')
@UseGuards(AuthGuard)
export class LocationsController {
  private async googleRequest(url: URL): Promise<GoogleGeocodeResult[]> {
    const env = getServerEnv();
    if (env.MAPS_PROVIDER !== 'google' || !env.GOOGLE_MAPS_API_KEY) {
      throw new ServiceUnavailableException('A licensed geocoding provider is not configured');
    }
    url.searchParams.set('key', env.GOOGLE_MAPS_API_KEY);
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new ServiceUnavailableException('Geocoding provider is unavailable');
    const payload = (await response.json()) as GoogleGeocodeResponse;
    if (payload.status !== 'OK' && payload.status !== 'ZERO_RESULTS') {
      throw new ServiceUnavailableException('Geocoding provider could not complete the request');
    }
    return payload.results ?? [];
  }

  private async nominatimRequest<T>(url: URL): Promise<T> {
    await waitForNominatimRateSlot();
    let response: Response;
    try {
      response = await fetch(url, {
        headers: {
          'User-Agent': NOMINATIM_USER_AGENT,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(NOMINATIM_TIMEOUT_MS),
      });
    } catch {
      throw new ServiceUnavailableException('Geocoding provider is unavailable');
    }
    if (!response.ok) {
      throw new ServiceUnavailableException('Geocoding provider is unavailable');
    }
    return (await response.json()) as T;
  }

  @Get('search')
  async search(@Query(new ZodValidationPipe(searchSchema)) query: z.infer<typeof searchSchema>) {
    const env = getServerEnv();
    if (env.MAPS_PROVIDER === 'google') {
      const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
      url.searchParams.set('address', query.query);
      url.searchParams.set('region', 'in');
      const results = await this.googleRequest(url);
      return {
        items: results.flatMap((result) => {
          const mapped = mapResult(result);
          return mapped ? [mapped] : [];
        }),
      };
    }

    const cacheKey = `search:${query.query.toLowerCase()}`;
    const cached = getCachedNominatim<MappedLocationResult[]>(cacheKey);
    if (cached !== undefined) {
      return { items: cached };
    }

    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('countrycodes', 'in');
    url.searchParams.set('limit', '5');
    url.searchParams.set('q', query.query);

    const payload = await this.nominatimRequest<NominatimResult[]>(url);
    const items = Array.isArray(payload)
      ? payload.flatMap((result) => {
          const mapped = mapNominatimResult(result);
          return mapped ? [mapped] : [];
        })
      : [];
    setCachedNominatim(cacheKey, items);
    return { items };
  }

  @Get('reverse')
  async reverse(@Query(new ZodValidationPipe(reverseSchema)) point: z.infer<typeof reverseSchema>) {
    const env = getServerEnv();
    if (env.MAPS_PROVIDER === 'google') {
      const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
      url.searchParams.set('latlng', `${point.latitude},${point.longitude}`);
      const results = await this.googleRequest(url);
      const first = results[0] ? mapResult(results[0]) : null;
      if (!first) return { item: null };
      return { item: first };
    }

    const cacheKey = `reverse:${point.latitude},${point.longitude}`;
    const cached = getCachedNominatim<MappedLocationResult | null>(cacheKey);
    if (cached !== undefined) {
      return { item: cached };
    }

    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('lat', String(point.latitude));
    url.searchParams.set('lon', String(point.longitude));

    const payload = await this.nominatimRequest<NominatimResult>(url);
    const item = payload ? mapNominatimResult(payload) : null;
    setCachedNominatim(cacheKey, item);
    return { item };
  }
}
