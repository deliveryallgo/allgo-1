import { PressableFeedback } from 'heroui-native';
import { useMemo, useState } from 'react';
import { Image, Linking, Platform, Text, View } from 'react-native';
import { sortStopsBySequence, type SharedStopPoint } from '@org/app-core';
import type { GeoPoint } from '@org/types';

export interface MapPreviewProps {
  point: GeoPoint | null;
  label?: string;
  secondaryPoint?: GeoPoint | null;
  secondaryLabel?: string;
  statusLabel?: string | null;
  etaMinutes?: number | null;
  height?: number;
  compact?: boolean;
  tileUrlTemplate?: string | null;
  tileAttribution?: string | null;
  onOpenExternalMaps?: (point: GeoPoint, label: string) => void;
  /** Optional ordered stops for multi-stop rides, multi-drop parcels and smart bundles. */
  stops?: SharedStopPoint[];
}

function StopsList({ stops }: { stops: SharedStopPoint[] }) {
  const ordered = sortStopsBySequence(stops);
  return (
    <View className="gap-1.5 border-t border-border bg-surface px-3.5 py-2.5">
      {ordered.map((stop, index) => (
        <View key={stop.id} className="flex-row items-center gap-2.5">
          <View
            className={`h-5 w-5 items-center justify-center rounded-full ${
              stop.kind === 'dropoff' ? 'bg-success' : 'bg-accent'
            }`}
          >
            <Text className="text-[10px] font-bold text-accent-foreground">{index + 1}</Text>
          </View>
          <Text className="flex-1 text-xs font-medium text-foreground" numberOfLines={1}>
            {stop.label}
          </Text>
          <Text className="text-[10px] text-muted uppercase">{stop.kind ?? 'stop'}</Text>
        </View>
      ))}
    </View>
  );
}

const TILE_SIZE = 256;

function resolveApprovedTileTemplate(explicitTemplate?: string | null): string | null {
  const provider = process.env['EXPO_PUBLIC_MAPS_PROVIDER'];
  const envTemplate = process.env['EXPO_PUBLIC_MAP_TILE_URL_TEMPLATE'];
  const candidate =
    explicitTemplate?.trim() || (provider === 'approved_tiles' ? envTemplate?.trim() : '') || '';

  if (!candidate) return null;
  const lower = candidate.toLowerCase();
  if (lower.includes('tile.openstreetmap.org')) {
    return null;
  }
  if (!lower.startsWith('https://') && !lower.startsWith('http://')) {
    return null;
  }
  if (!candidate.includes('{z}') || !candidate.includes('{x}') || !candidate.includes('{y}')) {
    return null;
  }
  return candidate;
}

function latLngToTileCoords(lat: number, lng: number, zoom: number) {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const xFloat = ((lng + 180) / 360) * n;
  const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const tileX = Math.floor(xFloat);
  const tileY = Math.floor(yFloat);
  const offsetX = (xFloat - tileX) * TILE_SIZE;
  const offsetY = (yFloat - tileY) * TILE_SIZE;
  return { tileX, tileY, offsetX, offsetY, maxTile: n };
}

function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const R = 6371;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLng = ((b.longitude - a.longitude) * Math.PI) / 180;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos((a.latitude * Math.PI) / 180) *
      Math.cos((b.latitude * Math.PI) / 180) *
      sinLng *
      sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function openNativeMaps(point: GeoPoint, label: string, origin?: GeoPoint | null) {
  const dest = `${point.latitude},${point.longitude}`;
  const encodedLabel = encodeURIComponent(label);
  const url = origin
    ? `https://www.google.com/maps/dir/?api=1&origin=${origin.latitude},${origin.longitude}&destination=${dest}&travelmode=driving`
    : Platform.OS === 'ios'
      ? `maps:0,0?q=${encodedLabel}@${dest}`
      : `geo:${dest}?q=${dest}(${encodedLabel})`;
  void Linking.openURL(url).catch(() => {
    void Linking.openURL(`https://maps.google.com/?q=${dest}`);
  });
}

export function MapPreview({
  point,
  label = 'Map Preview',
  secondaryPoint = null,
  secondaryLabel = 'Destination',
  statusLabel = null,
  etaMinutes = null,
  height,
  compact = false,
  tileUrlTemplate = null,
  tileAttribution = null,
  onOpenExternalMaps,
  stops,
}: MapPreviewProps) {
  const [zoom, setZoom] = useState(compact ? 14 : 15);
  const [tileFailed, setTileFailed] = useState(false);

  const mapHeight = height ?? (compact ? 156 : 228);
  const approvedTileTemplate = useMemo(
    () => resolveApprovedTileTemplate(tileUrlTemplate),
    [tileUrlTemplate],
  );

  const distanceKm = useMemo(() => {
    if (!point || !secondaryPoint) return null;
    return haversineKm(point, secondaryPoint);
  }, [point, secondaryPoint]);

  const computedEta = useMemo(() => {
    if (typeof etaMinutes === 'number') return etaMinutes;
    if (distanceKm === null) return null;
    return Math.max(3, Math.round((distanceKm / 24) * 60));
  }, [etaMinutes, distanceKm]);

  const tileGrid = useMemo(() => {
    if (!point || !approvedTileTemplate) return null;
    const centerLat = secondaryPoint
      ? (point.latitude + secondaryPoint.latitude) / 2
      : point.latitude;
    const centerLng = secondaryPoint
      ? (point.longitude + secondaryPoint.longitude) / 2
      : point.longitude;
    const { tileX, tileY, maxTile } = latLngToTileCoords(centerLat, centerLng, zoom);
    const tiles: Array<{ key: string; url: string; row: number; col: number }> = [];
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const tx = (((tileX + dx) % maxTile) + maxTile) % maxTile;
        const ty = Math.max(0, Math.min(maxTile - 1, tileY + dy));
        tiles.push({
          key: `${zoom}-${tx}-${ty}`,
          url: approvedTileTemplate
            .replace('{z}', String(zoom))
            .replace('{x}', String(tx))
            .replace('{y}', String(ty)),
          row: dy + 1,
          col: dx + 1,
        });
      }
    }
    return tiles;
  }, [approvedTileTemplate, point, secondaryPoint, zoom]);

  if (!point) {
    return (
      <View
        style={{ height: mapHeight }}
        className="items-center justify-center gap-1.5 rounded-3xl border border-border bg-surface p-4"
      >
        <View className="h-10 w-10 items-center justify-center rounded-full bg-default">
          <Text className="text-base font-bold text-muted">◎</Text>
        </View>
        <Text className="text-sm font-semibold text-foreground">{label}</Text>
        <Text className="text-xs text-muted">Select a location to preview on the map</Text>
      </View>
    );
  }

  const showApprovedTiles = Boolean(tileGrid && !tileFailed);
  const attributionText =
    tileAttribution?.trim() ||
    process.env['EXPO_PUBLIC_MAP_ATTRIBUTION']?.trim() ||
    'Approved Map Tiles';

  const handleOpenMaps = () => {
    const targetPoint = secondaryPoint ?? point;
    const targetLabel = secondaryPoint ? secondaryLabel : label;
    if (onOpenExternalMaps) {
      onOpenExternalMaps(targetPoint, targetLabel);
    } else {
      openNativeMaps(targetPoint, targetLabel, secondaryPoint ? point : null);
    }
  };

  return (
    <View className="overflow-hidden rounded-3xl border border-border bg-surface shadow-sm">
      <View style={{ height: mapHeight }} className="relative w-full overflow-hidden bg-default/60">
        {showApprovedTiles && tileGrid ? (
          <>
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                width: TILE_SIZE * 3,
                height: TILE_SIZE * 3,
                left: '50%',
                top: '50%',
                marginLeft: -(TILE_SIZE * 1.5),
                marginTop: -(TILE_SIZE * 1.5),
                flexDirection: 'row',
                flexWrap: 'wrap',
              }}
            >
              {tileGrid.map((tile) => (
                <Image
                  key={tile.key}
                  source={{ uri: tile.url }}
                  onError={() => setTileFailed(true)}
                  style={{ width: TILE_SIZE, height: TILE_SIZE }}
                />
              ))}
            </View>

            {/* Top-Left Status & Label Pill */}
            <View className="absolute top-3 left-3 flex-row items-center gap-1.5 rounded-full bg-surface/95 px-3 py-1.5 shadow-sm">
              <View className="h-2 w-2 rounded-full bg-accent" />
              <Text
                className="max-w-[190px] text-xs font-semibold text-foreground"
                numberOfLines={1}
              >
                {label}
              </Text>
              {statusLabel ? (
                <Text className="text-[11px] font-medium text-accent">· {statusLabel}</Text>
              ) : null}
            </View>

            {/* Top-Right Zoom Controls */}
            <View className="absolute top-3 right-3 gap-1">
              <PressableFeedback
                accessibilityLabel="Zoom in map"
                onPress={() => setZoom((z) => Math.min(18, z + 1))}
                className="h-8 w-8 items-center justify-center rounded-full bg-surface/95 shadow-sm"
              >
                <Text className="text-base font-bold text-foreground">+</Text>
              </PressableFeedback>
              <PressableFeedback
                accessibilityLabel="Zoom out map"
                onPress={() => setZoom((z) => Math.max(10, z - 1))}
                className="h-8 w-8 items-center justify-center rounded-full bg-surface/95 shadow-sm"
              >
                <Text className="text-base font-bold text-foreground">−</Text>
              </PressableFeedback>
            </View>

            {/* Center Marker Pin */}
            <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
              <View className="items-center">
                <View className="h-9 w-9 items-center justify-center rounded-full border-2 border-surface bg-accent shadow-md">
                  <View className="h-2.5 w-2.5 rounded-full bg-surface" />
                </View>
                <View className="-mt-1 h-2 w-2 rotate-45 bg-accent" />
              </View>
            </View>

            {/* Bottom-Left Distance / ETA Pill */}
            {distanceKm !== null ? (
              <View className="absolute bottom-3 left-3 rounded-full bg-surface/95 px-3 py-1.5 shadow-sm">
                <Text className="text-xs font-semibold text-foreground">
                  {distanceKm.toFixed(1)} km{computedEta ? ` · ~${computedEta} min` : ''}
                </Text>
              </View>
            ) : null}

            {/* Bottom-Right Open Maps CTA */}
            <PressableFeedback
              onPress={handleOpenMaps}
              className="absolute right-3 bottom-3 rounded-full bg-accent px-3.5 py-1.5 shadow-sm"
            >
              <Text className="text-xs font-semibold text-accent-foreground">
                {secondaryPoint ? 'Directions ↗' : 'Open in Maps ↗'}
              </Text>
            </PressableFeedback>
          </>
        ) : (
          <View className="flex-1 justify-between bg-accent/5 p-3.5">
            {/* Top Row: Status + Distance/ETA */}
            <View className="flex-row items-center justify-between gap-2">
              <View className="max-w-[68%] flex-row items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1">
                <View className="h-2 w-2 rounded-full bg-accent" />
                <Text className="text-xs font-semibold text-foreground" numberOfLines={1}>
                  {statusLabel ? statusLabel.replace(/_/g, ' ') : label}
                </Text>
              </View>
              {distanceKm !== null || computedEta !== null ? (
                <View className="rounded-full bg-accent/15 px-2.5 py-1">
                  <Text className="text-[11px] font-bold text-accent">
                    {distanceKm !== null ? `${distanceKm.toFixed(1)} km` : ''}
                    {distanceKm !== null && computedEta !== null ? ' · ' : ''}
                    {computedEta !== null ? `~${computedEta} min` : ''}
                  </Text>
                </View>
              ) : null}
            </View>

            {/* Center Visual Route / Location Summary */}
            {secondaryPoint ? (
              <View className="gap-2 rounded-2xl border border-border bg-surface/95 px-3.5 py-2.5">
                <View className="flex-row items-center gap-2.5">
                  <View className="h-2.5 w-2.5 rounded-full bg-accent" />
                  <View className="min-w-0 flex-1">
                    <Text className="text-[10px] font-semibold text-muted uppercase">
                      Pickup / Live
                    </Text>
                    <Text className="text-xs font-bold text-foreground" numberOfLines={1}>
                      {label}
                    </Text>
                  </View>
                </View>
                <View className="ml-1 h-2.5 w-0.5 bg-accent/40" />
                <View className="flex-row items-center gap-2.5">
                  <View className="h-2.5 w-2.5 rounded-full bg-success" />
                  <View className="min-w-0 flex-1">
                    <Text className="text-[10px] font-semibold text-muted uppercase">Drop-off</Text>
                    <Text className="text-xs font-bold text-foreground" numberOfLines={1}>
                      {secondaryLabel}
                    </Text>
                  </View>
                </View>
              </View>
            ) : (
              <View className="items-center justify-center gap-1.5 py-1">
                <View className="h-10 w-10 items-center justify-center rounded-full border-2 border-surface bg-accent shadow-sm">
                  <View className="h-2.5 w-2.5 rounded-full bg-surface" />
                </View>
                <Text className="text-xs font-bold text-foreground" numberOfLines={1}>
                  {label}
                </Text>
                <Text className="text-[11px] text-muted">
                  GPS {point.latitude.toFixed(4)}, {point.longitude.toFixed(4)}
                </Text>
              </View>
            )}

            {/* Bottom Action Row */}
            <View className="flex-row items-center justify-between gap-2">
              <Text className="flex-1 text-[11px] text-muted" numberOfLines={1}>
                {secondaryPoint ? 'Route summary active' : 'GPS coordinates ready'}
              </Text>
              <PressableFeedback
                onPress={handleOpenMaps}
                accessibilityRole="button"
                className="rounded-full bg-accent px-3.5 py-1.5 shadow-sm"
              >
                <Text className="text-xs font-semibold text-accent-foreground">
                  {secondaryPoint ? 'Directions ↗' : 'Open in Maps ↗'}
                </Text>
              </PressableFeedback>
            </View>
          </View>
        )}
      </View>

      {stops?.length ? <StopsList stops={stops} /> : null}

      {/* Footer Metadata Bar */}
      <View className="flex-row items-center justify-between gap-2 border-t border-border bg-surface px-3.5 py-2.5">
        <View className="min-w-0 flex-1">
          <Text className="text-[11px] font-medium text-muted" numberOfLines={1}>
            {secondaryPoint
              ? `${label} → ${secondaryLabel}`
              : `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`}
          </Text>
        </View>
        <Text className="text-[10px] text-muted">
          {showApprovedTiles ? attributionText : 'Native Maps Ready'}
        </Text>
      </View>
    </View>
  );
}
