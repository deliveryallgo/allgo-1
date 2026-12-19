import { create } from 'zustand';
import { API_CONFIG, getApiErrorMessage } from '../config/api';
import {
  catalogApi,
  type ApiBanner,
  type ApiServiceCategory,
} from '../services/api/catalog.api';

interface CatalogStoreState {
  services: ApiServiceCategory[];
  homeServices: ApiServiceCategory[];
  bannersByPlacement: Record<string, ApiBanner[]>;
  servicesLoadedAt: number | null;
  homeServicesLoadedAt: number | null;
  bannersLoadedAt: Record<string, number>;
  servicesLoading: boolean;
  servicesError: string | null;
  bannersError: string | null;
  fetchServices: (options?: { homeOnly?: boolean; force?: boolean }) => Promise<ApiServiceCategory[]>;
  fetchBanners: (placement: string, options?: { force?: boolean }) => Promise<ApiBanner[]>;
  resetCatalog: () => void;
}

const isFresh = (timestamp: number | null | undefined) =>
  typeof timestamp === 'number' && Date.now() - timestamp < API_CONFIG.catalogCacheTtlMs;

export const useCatalogStore = create<CatalogStoreState>()((set, get) => ({
  services: [],
  homeServices: [],
  bannersByPlacement: {},
  servicesLoadedAt: null,
  homeServicesLoadedAt: null,
  bannersLoadedAt: {},
  servicesLoading: false,
  servicesError: null,
  bannersError: null,

  fetchServices: async ({ homeOnly = false, force = false } = {}) => {
    const state = get();
    const cached = homeOnly ? state.homeServices : state.services;
    const loadedAt = homeOnly ? state.homeServicesLoadedAt : state.servicesLoadedAt;
    if (!force && cached.length > 0 && isFresh(loadedAt)) {
      return cached;
    }

    set({ servicesLoading: true, servicesError: null });
    try {
      const res = await catalogApi.getServices(homeOnly);
      const items = res.items ?? [];
      set(
        homeOnly
          ? {
              homeServices: items,
              homeServicesLoadedAt: Date.now(),
              servicesLoading: false,
              servicesError: null,
            }
          : {
              services: items,
              servicesLoadedAt: Date.now(),
              servicesLoading: false,
              servicesError: null,
            },
      );
      return items;
    } catch (err) {
      const message = getApiErrorMessage(err, 'Unable to load services');
      set({ servicesLoading: false, servicesError: message });
      throw err;
    }
  },

  fetchBanners: async (placement, { force = false } = {}) => {
    const state = get();
    const cached = state.bannersByPlacement[placement];
    if (!force && cached && isFresh(state.bannersLoadedAt[placement])) {
      return cached;
    }

    try {
      const res = await catalogApi.getBanners(placement);
      const items = res.items ?? [];
      set((prev) => ({
        bannersByPlacement: { ...prev.bannersByPlacement, [placement]: items },
        bannersLoadedAt: { ...prev.bannersLoadedAt, [placement]: Date.now() },
        bannersError: null,
      }));
      return items;
    } catch (err) {
      set({ bannersError: getApiErrorMessage(err, 'Unable to load banners') });
      return cached ?? [];
    }
  },

  resetCatalog: () =>
    set({
      services: [],
      homeServices: [],
      bannersByPlacement: {},
      servicesLoadedAt: null,
      homeServicesLoadedAt: null,
      bannersLoadedAt: {},
      servicesLoading: false,
      servicesError: null,
      bannersError: null,
    }),
}));

const EMPTY_BANNERS: ApiBanner[] = [];

/** Referentially stable selector for banners in a given placement. */
export const useBannersByPlacement = (placement: string): ApiBanner[] =>
  useCatalogStore((s) => s.bannersByPlacement[placement] ?? EMPTY_BANNERS);
