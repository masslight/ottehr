import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { GetChatUnreadStatusResponse } from 'utils/lib/types/api/chat-data.types';
import { getChatUnreadStatus } from '../../api/api';
import { useApiClients } from '../../hooks/useAppClients';
import { chatUnreadStatusQueryKey, clearChatUnreadStatus } from './chatUnreadStatus';

export const useChatUnreadStatus = (patientId: string | undefined, fallback: boolean): boolean => {
  const { oystehrZambda } = useApiClients();
  const { data } = useQuery<GetChatUnreadStatusResponse>({
    queryKey: chatUnreadStatusQueryKey(patientId ?? ''),
    queryFn: () => getChatUnreadStatus(oystehrZambda!, { patientId: patientId! }),
    enabled: false,
  });
  return data?.hasUnreadMessages ?? fallback;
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
        queryFn: () => getChatUnreadStatus(oystehrZambda, { patientId }),
        staleTime: 0,
      })
      .catch((error) => console.error('failed to re-check unread chat messages: ', error));
  }, [queryClient, oystehrZambda, patientId]);

  return { onMarkAllRead, onReadStateSettled };
};
