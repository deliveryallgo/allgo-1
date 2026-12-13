import { Controller, Get, Query, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { getServerEnv } from '@org/env';
import { z } from 'zod';
import { AuthGuard } from '../common/auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';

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

function mapResult(result: GoogleGeocodeResult) {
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
    const response = await fetch(url);
    if (!response.ok) throw new ServiceUnavailableException('Geocoding provider is unavailable');
    const payload = (await response.json()) as GoogleGeocodeResponse;
    if (payload.status !== 'OK' && payload.status !== 'ZERO_RESULTS') {
      throw new ServiceUnavailableException('Geocoding provider could not complete the request');
    }
    return payload.results ?? [];
  }

  @Get('search')
  async search(
    @Query(new ZodValidationPipe(searchSchema)) query: z.infer<typeof searchSchema>,
  ) {
    const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    url.searchParams.set('address', query.query);
    url.searchParams.set('region', 'in');
    const results = await this.googleRequest(url);
    return { items: results.flatMap((result) => { const mapped = mapResult(result); return mapped ? [mapped] : []; }) };
  }

  @Get('reverse')
  async reverse(
    @Query(new ZodValidationPipe(reverseSchema)) point: z.infer<typeof reverseSchema>,
  ) {
    const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    url.searchParams.set('latlng', `${point.latitude},${point.longitude}`);
    const results = await this.googleRequest(url);
    const first = results[0] ? mapResult(results[0]) : null;
    if (!first) return { item: null };
    return { item: first };
  }
}
