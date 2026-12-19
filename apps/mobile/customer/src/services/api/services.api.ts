import { API_ENDPOINTS, customerApi } from '../../config/api';

export interface ContentPageResponse {
  title: string;
  bodyMarkdown: string;
  slug?: string;
  updatedAt?: string | null;
}

export const customerContentApi = {
  getBySlug: (slug: string) =>
    customerApi.get<ContentPageResponse>(API_ENDPOINTS.content.bySlug(slug)),
};

export const ridesApi = {
  listMine: <T>() => customerApi.get<T[]>(API_ENDPOINTS.rides.mine()),
  getCategories: <T>() => customerApi.get<T>(API_ENDPOINTS.rides.categories()),
  getTrip: <T>(tripId: string) => customerApi.get<T>(API_ENDPOINTS.rides.trip(tripId)),
  getRequest: <T>(tripId: string) => customerApi.get<T>(API_ENDPOINTS.rides.requestDetail(tripId)),
};

export const parcelsApi = {
  listMine: <T>() => customerApi.get<T[]>(API_ENDPOINTS.parcels.mine()),
  getById: <T>(id: string) => customerApi.get<T>(API_ENDPOINTS.parcels.detail(id)),
};

export const supportApi = {
  getConfig: <T>() => customerApi.get<T>(API_ENDPOINTS.support.config()),
  listTickets: <T>() => customerApi.get<T>(API_ENDPOINTS.support.tickets()),
  getTicket: <T>(ticketId: string) => customerApi.get<T>(API_ENDPOINTS.support.ticket(ticketId)),
  createTicket: <T>(body: unknown) => customerApi.post<T>(API_ENDPOINTS.support.tickets(), body),
  postMessage: <T>(ticketId: string, body: unknown) =>
    customerApi.post<T>(API_ENDPOINTS.support.messages(ticketId), body),
};

export const laundryApi = {
  listShops: <T>() => customerApi.get<T>(API_ENDPOINTS.laundry.shops()),
  getShopServices: <T>(storeId: string) =>
    customerApi.get<T>(API_ENDPOINTS.laundry.shopServices(storeId)),
  listBookings: <T>() => customerApi.get<T>(API_ENDPOINTS.laundry.bookings()),
  getBooking: <T>(bookingId: string) =>
    customerApi.get<T>(API_ENDPOINTS.laundry.booking(bookingId)),
  createBooking: <T>(body: unknown) => customerApi.post<T>(API_ENDPOINTS.laundry.bookings(), body),
};

export const walletApi = {
  getMine: <T>() => customerApi.get<T>(API_ENDPOINTS.wallet.mine()),
};
