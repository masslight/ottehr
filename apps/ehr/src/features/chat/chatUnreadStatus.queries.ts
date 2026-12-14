import Oystehr from '@oystehr/sdk';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { GetChatUnreadStatusResponse } from 'utils/lib/types/api/chat-data.types';
import { getChatUnreadStatus } from '../../api/api';
import { useApiClients } from '../../hooks/useAppClients';
import { CHAT_UNREAD_STATUS_POLL_MS, chatUnreadStatusQueryKey, clearChatUnreadStatus } from './chatUnreadStatus';

const fetchChatUnreadStatus =
  (oystehr: Oystehr | undefined, patientId: string | undefined) => (): Promise<GetChatUnreadStatusResponse> => {
    if (!oystehr || !patientId) throw new Error('chat unread status needs an API client and a patient');
    return getChatUnreadStatus(oystehr, { patientId });
  };

/** Reads the cached status the tracking board fills in; it never fetches on its own. */
export const useChatUnreadStatus = (patientId: string | undefined, fallback: boolean): boolean => {
  const { oystehrZambda } = useApiClients();
  const { data } = useQuery({
    queryKey: chatUnreadStatusQueryKey(patientId ?? ''),
    queryFn: fetchChatUnreadStatus(oystehrZambda, patientId),
    enabled: false,
  });
  return data?.hasUnreadMessages ?? fallback;
};

export const usePolledChatUnreadStatus = (patientId: string | undefined, enabled: boolean): boolean | undefined => {
  const { oystehrZambda } = useApiClients();
  const { data } = useQuery({
    queryKey: chatUnreadStatusQueryKey(patientId ?? ''),
    queryFn: fetchChatUnreadStatus(oystehrZambda, patientId),
    enabled: enabled && Boolean(oystehrZambda && patientId),
    refetchInterval: CHAT_UNREAD_STATUS_POLL_MS,
    refetchIntervalInBackground: false,
  });
  return data?.hasUnreadMessages;
};

export interface ChatReadCallbacks {
  onMarkAllRead: () => void;
  onReadStateSettled: () => void;
}

export const useChatReadCallbacks = (patientId: string | undefined): ChatReadCallbacks => {
  const queryClient = useQueryClient();
  const { oystehrZambda } = useApiClients();

  const onMarkAllRead = useCallback(() => {
    if (patientId) clearChatUnreadStatus(queryClient, patientId);
  }, [queryClient, patientId]);

  const onReadStateSettled = useCallback(() => {
    if (!patientId || !oystehrZambda) return;
    queryClient
      .fetchQuery({
        queryKey: chatUnreadStatusQueryKey(patientId),
        queryFn: fetchChatUnreadStatus(oystehrZambda, patientId),
        staleTime: 0,
      })
      .catch((error) => console.error('failed to re-check unread chat messages: ', error));
  }, [queryClient, oystehrZambda, patientId]);

  return { onMarkAllRead, onReadStateSettled };
};
