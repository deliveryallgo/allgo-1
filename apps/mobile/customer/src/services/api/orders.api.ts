import type { OrderSummary } from '@org/types';
import { API_ENDPOINTS, customerApi } from '../../config/api';

export const ordersApi = {
  listMine: (limit = 50, offset = 0) =>
    customerApi.get<OrderSummary[]>(API_ENDPOINTS.orders.mine(limit, offset)),
  getById: <T>(orderId: string) => customerApi.get<T>(API_ENDPOINTS.orders.detail(orderId)),
  create: <T>(body: unknown, headers?: Record<string, string>) =>
    customerApi.post<T>(API_ENDPOINTS.orders.create(), body, headers),
  quote: <T>(body: unknown) => customerApi.post<T>(API_ENDPOINTS.orders.quote(), body),
  bundleQuote: <T>(body: unknown) => customerApi.post<T>(API_ENDPOINTS.orders.bundleQuote(), body),
  cancel: <T>(orderId: string, body?: unknown) =>
    customerApi.post<T>(API_ENDPOINTS.orders.cancel(orderId), body),
  review: <T>(orderId: string, body: unknown) =>
    customerApi.post<T>(API_ENDPOINTS.orders.review(orderId), body),
  getInvoice: <T>(orderId: string) => customerApi.get<T>(API_ENDPOINTS.orders.invoice(orderId)),
  reportIssue: <T>(orderId: string, body: unknown) =>
    customerApi.post<T>(API_ENDPOINTS.orders.issues(orderId), body),
  initiatePayment: <T>(orderId: string, body?: unknown) =>
    customerApi.post<T>(API_ENDPOINTS.orders.initiatePayment(orderId), body),
};
