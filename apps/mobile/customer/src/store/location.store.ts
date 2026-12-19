import { create } from 'zustand';

export interface SelectedLocation {
  label: string;
  addressLine?: string | null;
  latitude: number;
  longitude: number;
}

interface LocationStoreState {
  selectedLocation: SelectedLocation | null;
  setSelectedLocation: (location: SelectedLocation | null) => void;
  clearLocation: () => void;
}

export const useLocationStore = create<LocationStoreState>()((set) => ({
  selectedLocation: null,
  setSelectedLocation: (selectedLocation) => set({ selectedLocation }),
  clearLocation: () => set({ selectedLocation: null }),
}));
