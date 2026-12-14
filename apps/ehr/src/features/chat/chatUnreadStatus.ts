import { QueryClient } from '@tanstack/react-query';
import { GetChatUnreadStatusResponse } from 'utils/lib/types/api/chat-data.types';

export const CHAT_UNREAD_STATUS_QUERY_KEY = 'chat-unread-status';
export const CHAT_UNREAD_STATUS_POLL_MS = 10_000;

export const chatUnreadStatusQueryKey = (patientId: string): [string, string] => [
  CHAT_UNREAD_STATUS_QUERY_KEY,
  patientId,
];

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
  byPatient.forEach((hasUnreadMessages, patientId) => {
    const queryKey = chatUnreadStatusQueryKey(patientId);
    const state = queryClient.getQueryState<GetChatUnreadStatusResponse>(queryKey);
    if (state && state.dataUpdatedAt > requestedAt) return;
    if (state?.data?.hasUnreadMessages === hasUnreadMessages) return;
    queryClient.setQueryData<GetChatUnreadStatusResponse>(queryKey, { hasUnreadMessages });
  });
};

// A request already in flight may have been answered before the messages were marked read, so it is cancelled
// rather than reused.
export const recheckChatUnreadStatus = async (
  queryClient: QueryClient,
  patientId: string,
  queryFn: () => Promise<GetChatUnreadStatusResponse>
): Promise<GetChatUnreadStatusResponse> => {
  const queryKey = chatUnreadStatusQueryKey(patientId);
  await queryClient.cancelQueries({ queryKey });
  return queryClient.fetchQuery({ queryKey, queryFn, staleTime: 0 });
};

export const clearChatUnreadStatus = (queryClient: QueryClient, patientId: string): void => {
  const queryKey = chatUnreadStatusQueryKey(patientId);
  void queryClient.cancelQueries({ queryKey });
  queryClient.setQueryData<GetChatUnreadStatusResponse>(queryKey, { hasUnreadMessages: false });
};
