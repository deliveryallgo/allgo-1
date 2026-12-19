import { API_ENDPOINTS, customerApi } from '../../config/api';

export const addressesApi = {
  list: <T>() => customerApi.get<T[]>(API_ENDPOINTS.customers.addresses()),
  create: <T>(body: unknown) => customerApi.post<T>(API_ENDPOINTS.customers.addresses(), body),
  update: <T>(id: string, body: unknown) =>
    customerApi.patch<T>(API_ENDPOINTS.customers.address(id), body),
  remove: (id: string) => customerApi.delete<unknown>(API_ENDPOINTS.customers.address(id)),
};
