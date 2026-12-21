import { configureDevicePositionProvider } from '@org/app-core';

type ExpoLocationModule = {
  requestForegroundPermissionsAsync: () => Promise<{ status: string }>;
  getCurrentPositionAsync: (options?: {
    accuracy?: number;
  }) => Promise<{ coords: { latitude: number; longitude: number } }>;
  Accuracy?: { Balanced?: number };
};

configureDevicePositionProvider(async () => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const expoLocation = require('expo-location') as ExpoLocationModule;
    const perm = await expoLocation.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return null;
    const pos = await expoLocation.getCurrentPositionAsync({
      accuracy: expoLocation.Accuracy?.Balanced,
    });
    return { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
  } catch {
    return null;
  }
});

export * from './components';
export * from './pages';
export * from './lib';
export * from './hooks';
export * from './theme';
export * from './utils';
export {
  detectCurrentLocation,
  geocodeAddress,
  getCurrentDevicePosition,
  isValidGeoPoint,
  registerApiGeocoder,
  resolveCoordinatesFromAddress,
  reverseGeocode,
  searchAddressSuggestions,
  type GeocodedLocation,
  type MobileFileAsset,
  groupCartLinesByStore,
  inferBundleOrderType,
  type BundleOrderType,
  type BundleStoreGroup,
  formatPaiseAsInr,
  paiseToRupees,
  parseDecimalStringToPaise,
  roundMoney,
} from '@org/app-core';
