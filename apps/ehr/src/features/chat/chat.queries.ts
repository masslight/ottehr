import { MessagingGetMessagingConfigResponse } from '@oystehr/sdk';
import { useMutation, UseMutationResult, useQuery, UseQueryResult } from '@tanstack/react-query';
import { enqueueSnackbar } from 'notistack';
import { Dispatch, SetStateAction, useCallback, useEffect, useRef, useState } from 'react';
import { useErrorQuery } from 'utils/lib/frontend/hooks/useErrorQuery';
import { useSuccessQuery } from 'utils/lib/frontend/hooks/useSuccessQuery';
import { replaceTemplateVariablesHandlebars } from 'utils/lib/helpers/helpers';
import { BRANDING_CONFIG } from 'utils/lib/ottehr-config/branding';
import { QuickTextQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { getConversationPage, getQuickTextQuickPicks, sendChatMessage } from '../../api/api';
import { useApiClients } from '../../hooks/useAppClients';
import { MessageModel } from './ChatModal';
import { mergeConversationMessages, pollAfter } from './conversation';

export const PATIENT_CHAT_DATA_QUERY_KEY = 'patient-chat-data';

export const CHAT_PAGE_SIZE = 30;
export const CHAT_POLL_INTERVAL_MS = 7_000;

export interface ChatConversation {
  messages: MessageModel[];
  setMessages: Dispatch<SetStateAction<MessageModel[]>>;
  isInitialLoading: boolean;
  hasOlder: boolean;
  isLoadingOlder: boolean;
  loadOlder: () => Promise<boolean>;
  pollNewer: () => Promise<void>;
}

export const useChatConversation = (patientId: string, timezone: string, enabled: boolean): ChatConversation => {
  const { oystehrZambda } = useApiClients();
  const conversationKey = `${patientId}|${timezone}`;
  const [shownKey, setShownKey] = useState(conversationKey);
  const [messages, setMessages] = useState<MessageModel[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>();
  const [initialLoaded, setInitialLoaded] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const currentKey = useRef(conversationKey);
  currentKey.current = conversationKey;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const pollInFlight = useRef<string | undefined>();
  const olderInFlight = useRef<string | undefined>();

  if (shownKey !== conversationKey) {
    setShownKey(conversationKey);
    setMessages([]);
    setNextCursor(undefined);
    setInitialLoaded(false);
    setIsLoadingOlder(false);
  }

  useEffect(() => {
    if (!enabled || !oystehrZambda) return;
    let cancelled = false;
    getConversationPage(oystehrZambda, { patientId, timezone, limit: CHAT_PAGE_SIZE })
      .then((page) => {
        if (cancelled) return;
        setMessages((shown) => mergeConversationMessages(shown, page.messages));
        setNextCursor(page.nextCursor);
      })
      .catch((error) => console.error('failed to load chat messages: ', error))
      .finally(() => {
        if (!cancelled) setInitialLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, oystehrZambda, patientId, timezone]);

  const pollNewer = useCallback(async (): Promise<void> => {
    const key = `${patientId}|${timezone}`;
    if (!oystehrZambda || currentKey.current !== key) return;
    const after = pollAfter(messagesRef.current);
    const page = await getConversationPage(oystehrZambda, {
      patientId,
      timezone,
      limit: CHAT_PAGE_SIZE,
      ...(after ? { after } : {}),
    });
    if (currentKey.current !== key) return;
    setMessages((shown) => mergeConversationMessages(shown, page.messages));
    if (!after) setNextCursor(page.nextCursor);
  }, [oystehrZambda, patientId, timezone]);

  useEffect(() => {
    if (!enabled || !initialLoaded) return;
    const interval = setInterval(() => {
      if (document.hidden || pollInFlight.current === conversationKey) return;
      pollInFlight.current = conversationKey;
      pollNewer()
        .catch((error) => console.error('failed to poll chat messages: ', error))
        .finally(() => {
          if (pollInFlight.current === conversationKey) pollInFlight.current = undefined;
        });
    }, CHAT_POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [enabled, initialLoaded, pollNewer, conversationKey]);

  const loadOlder = useCallback(async (): Promise<boolean> => {
    const key = `${patientId}|${timezone}`;
    if (!oystehrZambda || !nextCursor || olderInFlight.current === key || currentKey.current !== key) return true;
    olderInFlight.current = key;
    setIsLoadingOlder(true);
    try {
      const page = await getConversationPage(oystehrZambda, {
        patientId,
        timezone,
        limit: CHAT_PAGE_SIZE,
        before: nextCursor,
      });
      if (currentKey.current !== key) return true;
      setMessages((shown) => mergeConversationMessages(shown, page.messages));
      setNextCursor(page.nextCursor);
      return true;
    } catch (error) {
      console.error('failed to load older chat messages: ', error);
      return false;
    } finally {
      if (olderInFlight.current === key) {
        olderInFlight.current = undefined;
        if (currentKey.current === key) setIsLoadingOlder(false);
      }
    }
  }, [oystehrZambda, nextCursor, patientId, timezone]);

  return {
    messages,
    setMessages,
    isInitialLoading: enabled && !initialLoaded,
    hasOlder: nextCursor !== undefined,
    isLoadingOlder,
    loadOlder,
    pollNewer,
  };
};

export const useSendMessagesMutation = (
  patientId: string,
  message: string,
  onSuccess: (data: MessageModel) => void,
  onError: (error: Error) => void
): UseMutationResult<MessageModel, Error, MessageModel> => {
  const { oystehrZambda } = useApiClients();

  return useMutation({
    mutationKey: ['chat-messages'],

    mutationFn: async (pendingMessage: MessageModel): Promise<MessageModel> => {
      if (oystehrZambda === undefined) {
        throw new Error(`Message send failed. OystehrUndefined`);
      }
      const { results } = await sendChatMessage(oystehrZambda, { patientId, message });
      const failedCount = results.filter((result) => result.error).length;
      if (failedCount > 0) {
        enqueueSnackbar(`Message was sent to ${results.length - failedCount} of ${results.length} numbers`, {
          variant: 'warning',
        });
      }
      const sendIds = results.flatMap((result) => (result.communicationId ? [result.communicationId] : []));
      if (sendIds.length === 0) {
        return { ...pendingMessage, sendIds, isLocal: true };
      }
      return { ...pendingMessage, resolvedId: sendIds[0], id: sendIds[0], sendIds, isLocal: true };
    },

    onSuccess,
    onError,
  });
};

export interface QuickTextsContext {
  patientAppUrl?: string;
  patientFirstName?: string;
  patientLastName?: string;
  visitId?: string;
  locationName?: string;
  locationReviewLink?: string;
  bookingTime?: string;
  officePhone?: string;
  supportPhone?: string;
}

export interface ResolvedQuickText {
  name: string;
  english: string;
  spanish?: string;
}

export const QUICK_TEXT_TOKEN_IDS = [
  'patient-first-name',
  'patient-last-name',
  'paperwork-url',
  'ai-interview-url',
  'practice-name',
  'location-name',
  'location-review-link',
  'booking-time',
  'office-phone',
  'support-phone',
] as const;

export const buildQuickTextVariables = (ctx: QuickTextsContext): Record<string, string> => ({
  'patient-first-name': ctx.patientFirstName ?? '',
  'patient-last-name': ctx.patientLastName ?? '',
  'paperwork-url': ctx.patientAppUrl && ctx.visitId ? `${ctx.patientAppUrl}/visit/${ctx.visitId}` : '',
  'ai-interview-url':
    ctx.patientAppUrl && ctx.visitId ? `${ctx.patientAppUrl}/visit/${ctx.visitId}/ai-interview-start` : '',
  'practice-name': BRANDING_CONFIG.projectName,
  'location-name': ctx.locationName ?? '',
  'location-review-link': ctx.locationReviewLink ?? '',
  'booking-time': ctx.bookingTime ?? '',
  'office-phone': ctx.officePhone ?? '',
  'support-phone': ctx.supportPhone ?? '',
});

// replaceTemplateVariablesHandlebars leaves a {{token}} in place when it has no value; such text must not be sent.
export const hasUnresolvedTokens = (text: string | undefined): boolean => /\{\{[\w-]+\}\}/.test(text ?? '');

export const resolveQuickText = (
  quickPick: QuickTextQuickPickData,
  vars: Record<string, string>
): ResolvedQuickText => ({
  name: quickPick.name,
  english: replaceTemplateVariablesHandlebars(quickPick.english, vars),
  spanish: quickPick.spanish ? replaceTemplateVariablesHandlebars(quickPick.spanish, vars) : undefined,
});

export const useQuickTextsQuery = (): UseQueryResult<QuickTextQuickPickData[], Error> => {
  const { oystehrZambda } = useApiClients();

  return useQuery({
    queryKey: ['quick-text-quick-picks'],
    queryFn: async () => {
      const response = await getQuickTextQuickPicks(oystehrZambda!);
      return [...response.quickPicks].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    },
    enabled: !!oystehrZambda,
  });
};

export const useGetMessagingConfigQuery = (
  onSuccess?: (data: MessagingGetMessagingConfigResponse | null) => void,
  onError?: () => void
): UseQueryResult<MessagingGetMessagingConfigResponse, Error> => {
  const { oystehr } = useApiClients();

  const queryResult = useQuery({
    queryKey: ['messaging-config'],

    queryFn: async () => {
      if (!oystehr) {
        throw new Error('API client not available');
      }
      return await oystehr.messaging.getMessagingConfig();
    },

    enabled: !!oystehr,
  });

  useSuccessQuery(queryResult.data, onSuccess);

  useErrorQuery(queryResult.error, onError);

  return queryResult;
};
