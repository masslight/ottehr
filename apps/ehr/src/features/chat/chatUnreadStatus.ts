import { QueryClient } from '@tanstack/react-query';
import { GetChatUnreadStatusResponse } from 'utils/lib/types/api/chat-data.types';

export const CHAT_UNREAD_STATUS_QUERY_KEY = 'chat-unread-status';
export const CHAT_UNREAD_STATUS_POLL_MS = 10_000;

export const chatUnreadStatusQueryKey = (patientId: string): [string, string] => [
  CHAT_UNREAD_STATUS_QUERY_KEY,
  patientId,
];

const pendingReads = new WeakMap<QueryClient, Map<string, number>>();

const pendingReadsOf = (queryClient: QueryClient): Map<string, number> => {
  let pending = pendingReads.get(queryClient);
  if (!pending) {
    pending = new Map();
    pendingReads.set(queryClient, pending);
  }
  return pending;
};

const startPendingRead = (queryClient: QueryClient, patientId: string): void => {
  const pending = pendingReadsOf(queryClient);
  pending.set(patientId, (pending.get(patientId) ?? 0) + 1);
};

const endPendingRead = (queryClient: QueryClient, patientId: string): void => {
  const pending = pendingReadsOf(queryClient);
  const count = (pending.get(patientId) ?? 0) - 1;
  if (count > 0) pending.set(patientId, count);
  else pending.delete(patientId);
};

interface BoardAppointment {
  patient: { id: string };
  smsModel?: { hasUnreadMessages: boolean };
}

export const syncChatUnreadStatuses = (
  queryClient: QueryClient,
  appointments: BoardAppointment[],
  requestedAt: number
): void => {
  const byPatient = new Map<string, boolean>();
  appointments.forEach(({ patient, smsModel }) => {
    if (!patient?.id || !smsModel) return;
    byPatient.set(patient.id, (byPatient.get(patient.id) ?? false) || smsModel.hasUnreadMessages);
  });
  const pending = pendingReadsOf(queryClient);
  byPatient.forEach((hasUnreadMessages, patientId) => {
    if (pending.has(patientId)) return;
    const queryKey = chatUnreadStatusQueryKey(patientId);
    const state = queryClient.getQueryState<GetChatUnreadStatusResponse>(queryKey);
    if (state && state.dataUpdatedAt > requestedAt) return;
    if (state?.data?.hasUnreadMessages === hasUnreadMessages) return;
    queryClient.setQueryData<GetChatUnreadStatusResponse>(queryKey, { hasUnreadMessages });
  });
};

// A request already in flight may have been answered before the messages were marked read, so it is cancelled
// rather than reused. Board updates for the patient stay ignored from clearChatUnreadStatus until this settles.
export const recheckChatUnreadStatus = async (
  queryClient: QueryClient,
  patientId: string,
  queryFn: () => Promise<GetChatUnreadStatusResponse>
): Promise<GetChatUnreadStatusResponse> => {
  const queryKey = chatUnreadStatusQueryKey(patientId);
  try {
    await queryClient.cancelQueries({ queryKey });
    return await queryClient.fetchQuery({ queryKey, queryFn, staleTime: 0 });
  } finally {
    endPendingRead(queryClient, patientId);
  }
};

export const clearChatUnreadStatus = (queryClient: QueryClient, patientId: string): void => {
  const queryKey = chatUnreadStatusQueryKey(patientId);
  startPendingRead(queryClient, patientId);
  void queryClient.cancelQueries({ queryKey });
  queryClient.setQueryData<GetChatUnreadStatusResponse>(queryKey, { hasUnreadMessages: false });
};
