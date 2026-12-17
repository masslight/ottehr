import { create } from 'zustand';

export const NOTIFICATION_LABELS = {
  newInvoices: 'New invoices',
  completedVisits: 'Completed visits / results',
  expiredRequests: 'Expired requests',
  cancelledRequests: 'Cancelled requests',
} as const;

export type NotificationType = keyof typeof NOTIFICATION_LABELS;

export const NOTIFICATION_CHANNEL_LABELS = {
  email: 'Email',
  sms: 'SMS',
} as const;

export type NotificationChannel = keyof typeof NOTIFICATION_CHANNEL_LABELS;

export type NotificationPreferences = Record<NotificationType, Record<NotificationChannel, boolean>>;

interface NotificationsState {
  preferences: NotificationPreferences;
  setPreferences: (preferences: NotificationPreferences) => void;
}

// Prototype-only store: the signed-in user's preferences, edits live for the session.
export const useNotificationsStore = create<NotificationsState>()((set) => ({
  preferences: {
    newInvoices: { email: true, sms: false },
    completedVisits: { email: true, sms: true },
    expiredRequests: { email: true, sms: false },
    cancelledRequests: { email: true, sms: false },
  },
  setPreferences: (preferences) => set({ preferences }),
}));
