import type {
  DishDiscoveryResponse,
  NearbyStoreResult,
  SpotlightRestaurant,
} from '@org/types';
import { API_ENDPOINTS, customerApi } from '../../config/api';

export interface ApiServiceCategory {
  id: string;
  slug: string;
  name: string;
  iconUrl?: string | null;
  serviceType: string;
  status: 'active' | 'coming_soon' | 'disabled';
}

export interface ApiBanner {
  id: string;
  title: string;
  subtitle?: string | null;
  imageUrl: string;
  deepLink?: string | null;
}

export interface NearbyStoresResponse {
  stores: NearbyStoreResult[];
  spotlight?: SpotlightRestaurant[];
}

export const catalogApi = {
  getServices: (homeOnly = false) =>
    customerApi.get<{ items: ApiServiceCategory[] }>(API_ENDPOINTS.services.list(homeOnly)),

  getBanners: (placement?: string) =>
    customerApi.get<{ items: ApiBanner[] }>(API_ENDPOINTS.banners.list(placement)),

  getNearbyStores: (params: URLSearchParams | string) =>
    customerApi.get<NearbyStoreResult[] | NearbyStoresResponse>(
      API_ENDPOINTS.discovery.nearby(params),
    ),

  getDishes: (params: URLSearchParams | string) =>
    customerApi.get<DishDiscoveryResponse>(API_ENDPOINTS.discovery.dishes(params)),

  getStoreMenu: <T>(storeId: string) =>
    customerApi.get<T>(API_ENDPOINTS.catalog.storeMenu(storeId)),

  getStoreOffers: <T>(storeId: string) =>
    customerApi.get<T>(API_ENDPOINTS.catalog.storeOffers(storeId)),

  getProduct: <T>(productId: string) => customerApi.get<T>(API_ENDPOINTS.catalog.item(productId)),

  notifyMe: (itemId: string) =>
    customerApi.post<unknown>(API_ENDPOINTS.catalog.notifyMe(itemId)),
};
