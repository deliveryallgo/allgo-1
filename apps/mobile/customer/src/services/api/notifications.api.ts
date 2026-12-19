import { API_ENDPOINTS, customerApi } from '../../config/api';

export interface NotificationRecord {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  isRead: boolean;
}

export const notificationsApi = {
  list: () => customerApi.get<NotificationRecord[]>(API_ENDPOINTS.notifications.list()),
  markRead: (id: string) => customerApi.patch<unknown>(API_ENDPOINTS.notifications.markRead(id)),
  markAllRead: () => customerApi.patch<unknown>(API_ENDPOINTS.notifications.markAllRead()),
};
