import { create } from 'zustand';
import { getApiErrorMessage } from '../config/api';
import {
  notificationsApi,
  type NotificationRecord,
} from '../services/api/notifications.api';

interface NotificationsStoreState {
  items: NotificationRecord[];
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  hasLoaded: boolean;
  fetchNotifications: (options?: { refresh?: boolean }) => Promise<NotificationRecord[]>;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  resetNotifications: () => void;
}

export const useNotificationsStore = create<NotificationsStoreState>()((set, get) => ({
  items: [],
  loading: false,
  refreshing: false,
  error: null,
  hasLoaded: false,

  fetchNotifications: async ({ refresh = false } = {}) => {
    const state = get();
    set({
      loading: !refresh && !state.hasLoaded,
      refreshing: refresh,
      error: null,
    });
    try {
      const list = await notificationsApi.list();
      set({
        items: list,
        loading: false,
        refreshing: false,
        error: null,
        hasLoaded: true,
      });
      return list;
    } catch (err) {
      const message = getApiErrorMessage(err, 'Unable to load notifications');
      set({ loading: false, refreshing: false, error: message });
      throw err;
    }
  },

  markAsRead: async (id) => {
    const previous = get().items;
    const target = previous.find((n) => n.id === id);
    if (!target || target.isRead) return;

    // Optimistic update
    set({ items: previous.map((n) => (n.id === id ? { ...n, isRead: true } : n)) });
    try {
      await notificationsApi.markRead(id);
    } catch {
      // Roll back on failure
      set({ items: previous });
    }
  },

  markAllAsRead: async () => {
    const previous = get().items;
    if (!previous.some((n) => !n.isRead)) return;

    set({ items: previous.map((n) => ({ ...n, isRead: true })) });
    try {
      await notificationsApi.markAllRead();
    } catch (err) {
      set({ items: previous });
      throw err;
    }
  },

  resetNotifications: () =>
    set({
      items: [],
      loading: false,
      refreshing: false,
      error: null,
      hasLoaded: false,
    }),
}));

/** Selector: unread notification count for header badges. */
export const useUnreadNotificationCount = () =>
  useNotificationsStore((s) => s.items.reduce((count, n) => count + (n.isRead ? 0 : 1), 0));
