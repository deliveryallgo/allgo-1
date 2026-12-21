import { Alert, Button, Input, Label, TextField } from 'heroui-native';
import { useState } from 'react';
import { View } from 'react-native';
import {
  detectCurrentLocation,
  resolveCoordinatesFromAddress,
  reverseGeocode,
} from '@org/app-core';
import type { GeoPoint } from '@org/types';
import { LocationPicker } from '../location-picker';

export interface StoreFormValues {
  storeName: string;
  addressLine1: string;
  city: string;
  state?: string;
  postalCode: string;
  latitude?: number;
  longitude?: number;
  serviceRadiusKm?: number;
}

export interface StoreFormProps {
  initialValues?: Partial<StoreFormValues>;
  onSubmit: (values: StoreFormValues) => void;
  isSubmitting?: boolean;
}

export function StoreForm({ initialValues, onSubmit, isSubmitting = false }: StoreFormProps) {
  const [storeName, setStoreName] = useState(initialValues?.storeName ?? '');
  const [addressLine1, setAddressLine1] = useState(initialValues?.addressLine1 ?? '');
  const [city, setCity] = useState(initialValues?.city ?? '');
  const [stateName, setStateName] = useState(initialValues?.state ?? '');
  const [postalCode, setPostalCode] = useState(initialValues?.postalCode ?? '');
  const [serviceRadiusKm, setServiceRadiusKm] = useState(
    initialValues?.serviceRadiusKm ? String(initialValues.serviceRadiusKm) : '',
  );
  const [coordinates, setCoordinates] = useState<GeoPoint | null>(
    initialValues?.latitude && initialValues?.longitude
      ? { latitude: initialValues.latitude, longitude: initialValues.longitude }
      : null,
  );
  const [locating, setLocating] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const handleDetectGps = async () => {
    setLocating(true);
    setLocationError(null);
    try {
      const detected = await detectCurrentLocation();
      if (!detected) {
        setLocationError('Unable to detect GPS. Search your store address above to pin it on the map.');
        return;
      }
      setCoordinates({ latitude: detected.latitude, longitude: detected.longitude });
      if (detected.addressLine1 || detected.displayName) {
        setAddressLine1(detected.addressLine1 || detected.displayName);
      }
      if (detected.city) setCity(detected.city);
      if (detected.state) setStateName(detected.state);
      if (detected.postalCode) setPostalCode(detected.postalCode);
    } finally {
      setLocating(false);
    }
  };

  const handlePinChange = async (point: GeoPoint, label: string) => {
    setCoordinates(point);
    setLocationError(null);
    if (label && label !== 'Pinned Location' && !addressLine1.trim()) {
      setAddressLine1(label);
    }
    try {
      const reversed = await reverseGeocode(point);
      if (reversed) {
        if (reversed.addressLine1 || reversed.displayName) {
          setAddressLine1(reversed.addressLine1 || reversed.displayName);
        }
        if (reversed.city) setCity(reversed.city);
        if (reversed.state) setStateName(reversed.state);
        if (reversed.postalCode) setPostalCode(reversed.postalCode);
      }
    } catch {
      // Keep pinned coordinates even if reverse lookup fails
    }
  };

  const handleSave = async () => {
    setLocationError(null);
    let resolved = coordinates;
    if (!resolved) {
      setResolving(true);
      try {
        const geocoded = await resolveCoordinatesFromAddress({
          addressLine1,
          city,
          state: stateName,
          postalCode,
        });
        if (!geocoded) {
          setLocationError(
            'Could not locate this address. Tap Find or Use Current GPS above to pin your store on the map.',
          );
          return;
        }
        resolved = { latitude: geocoded.latitude, longitude: geocoded.longitude };
        setCoordinates(resolved);
      } finally {
        setResolving(false);
      }
    }
    onSubmit({
      storeName: storeName.trim(),
      addressLine1: addressLine1.trim(),
      city: city.trim(),
      state: stateName.trim() || undefined,
      postalCode: postalCode.trim(),
      latitude: resolved.latitude,
      longitude: resolved.longitude,
      serviceRadiusKm: Math.min(50, Math.max(1, Number(serviceRadiusKm) || 5)),
    });
  };

  return (
    <View className="gap-3">
      <TextField isRequired isDisabled={isSubmitting}>
        <Label>Store Name</Label>
        <Input
          value={storeName}
          onChangeText={setStoreName}
          placeholder="Store branch name"
        />
      </TextField>

      <View className="gap-1.5">
        <Label>Pin Store Location on Map</Label>
        <LocationPicker
          value={coordinates}
          address={addressLine1}
          isLocating={locating}
          onUseCurrentLocation={() => void handleDetectGps()}
          onChange={(point, label) => {
            void handlePinChange(point, label);
          }}
        />
      </View>

      <TextField isRequired isDisabled={isSubmitting}>
        <Label>Address</Label>
        <Input
          value={addressLine1}
          onChangeText={setAddressLine1}
          placeholder="Street address"
        />
      </TextField>

      <View className="flex-row gap-2">
        <TextField isRequired isDisabled={isSubmitting} className="flex-1">
          <Label>City</Label>
          <Input value={city} onChangeText={setCity} placeholder="City" />
        </TextField>
        <TextField isDisabled={isSubmitting} className="flex-1">
          <Label>State</Label>
          <Input value={stateName} onChangeText={setStateName} placeholder="State" />
        </TextField>
      </View>

      <View className="flex-row gap-2">
        <TextField isDisabled={isSubmitting} className="flex-1">
          <Label>Postal Code</Label>
          <Input value={postalCode} onChangeText={setPostalCode} placeholder="Postal code" />
        </TextField>
        <TextField isDisabled={isSubmitting} className="w-32">
          <Label>Radius (km)</Label>
          <Input
            value={serviceRadiusKm}
            onChangeText={setServiceRadiusKm}
            placeholder="5"
            keyboardType="numeric"
          />
        </TextField>
      </View>

      {locationError ? (
        <Alert status="danger" className="rounded-2xl">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description className="text-xs">{locationError}</Alert.Description>
          </Alert.Content>
        </Alert>
      ) : null}

      <Button
        isDisabled={
          isSubmitting || resolving || !storeName.trim() || !addressLine1.trim() || !city.trim()
        }
        onPress={() => void handleSave()}
      >
        <Button.Label>{resolving ? 'Locating store...' : 'Save Store'}</Button.Label>
      </Button>
    </View>
  );
}
