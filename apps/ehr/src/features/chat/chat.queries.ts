import { MessagingGetMessagingConfigResponse, TransactionalSMSSendResponse } from '@oystehr/sdk';
import { useMutation, UseMutationResult, useQuery, UseQueryResult } from '@tanstack/react-query';
import { Location } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { LOCATION_REVIEW_LINK_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { useErrorQuery } from 'utils/lib/frontend/hooks/useErrorQuery';
import { useSuccessQuery } from 'utils/lib/frontend/hooks/useSuccessQuery';
import { replaceTemplateVariablesHandlebars } from 'utils/lib/helpers/helpers';
import { BRANDING_CONFIG } from 'utils/lib/ottehr-config/branding';
import { ConversationMessage, SMSRecipient } from 'utils/lib/types/api/messaging.types';
import { QuickTextQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { getSupportPhoneFor } from 'utils/lib/utils/support-dialog';
import { getConversation, getQuickTextQuickPicks } from '../../api/api';
import { useApiClients } from '../../hooks/useAppClients';
import { MessageModel } from './ChatModal';

export const CHAT_MESSAGES_QUERY_KEY = 'chat-messages';
export const PATIENT_CHAT_DATA_QUERY_KEY = 'patient-chat-data';

export const useFetchChatMessagesQuery = (
  timezone: string,
  patientId: string,
  numbersToSendTo?: string[],
  onSuccess?: (data: ConversationMessage[] | null) => void,
  refetchInterval?: number | false
): UseQueryResult<ConversationMessage[] | null, Error> => {
  const { oystehrZambda } = useApiClients();

  const queryResult = useQuery({
    queryKey: [CHAT_MESSAGES_QUERY_KEY, patientId, numbersToSendTo, timezone],

    queryFn: async () => {
      const data = await getConversation(oystehrZambda!, { patientId, timezone });
      return data ? data : null;
    },

    enabled: Boolean(oystehrZambda && numbersToSendTo?.length && timezone),
    refetchInterval,
    refetchIntervalInBackground: false,
  });

  useSuccessQuery(queryResult.data, onSuccess);

  return queryResult;
};

export const useSendMessagesMutation = (
  recipients: SMSRecipient[],
  message: string,
  onSuccess: (data: MessageModel) => void,
  onError: (error: Error) => void
): UseMutationResult<MessageModel, Error, MessageModel> => {
  const { oystehr } = useApiClients();

  return useMutation({
    mutationKey: ['chat-messages'],

    mutationFn: async (pendingMessage: MessageModel): Promise<MessageModel> => {
      if (oystehr === undefined) {
        throw new Error(`Message send failed. OystehrUndefined`);
      }
      const messageSends = recipients.map(
        (recipient): Promise<TransactionalSMSSendResponse> =>
          oystehr?.transactionalSMS.send({
            message,
            resource: recipient.recipientResourceUri,
          })
      );
      const outputs = await Promise.allSettled(messageSends);
      const firstSuccess = outputs.find((result) => {
        if (result.status === 'fulfilled') {
          return true;
        }
        return false;
      });
      if (firstSuccess) {
        const result = (firstSuccess as PromiseFulfilledResult<TransactionalSMSSendResponse>).value;
        return { ...pendingMessage, resolvedId: result.resourceId, id: result.resourceId! };
      } else {
        const firstFailure = outputs.find((result) => {
          if (result.status === 'rejected') {
            return true;
          }
          return false;
        }) as PromiseRejectedResult | undefined;

        if (firstFailure) {
          throw new Error(`Message send failed: ${firstFailure.reason}`);
        } else {
          throw new Error(`Message send failed.`);
        }
      }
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
  /** No visit to link to (a journal row with no visit): quick texts that need a visit aren't offered. */
  noVisit?: boolean;
  /** No visit today or upcoming booking (a journal row whose visits are over): no paperwork link, AI interview link or booking time. */
  noLinkVisit?: boolean;
  /** No Location (a journal row with no visit whose to-dos have none): no office phone or location values. */
  noLocation?: boolean;
  /** The journal chat's visit-link visit, when at another Location: quick texts with a visit value take its location values. */
  linkVisitLocation?: Pick<QuickTextsContext, 'locationName' | 'locationReviewLink' | 'officePhone' | 'supportPhone'>;
}

/** A visit's quick-text values (the tracking board row's and the journal chat's). */
export const visitQuickTextsContext = (visit: {
  patientFirstName?: string;
  patientLastName?: string;
  visitId?: string;
  /** ISO start. */
  start?: string;
  location?: Location;
  officePhone: string;
  phonesByLocationName: Record<string, string>;
}): QuickTextsContext => {
  const start = visit.start ? DateTime.fromISO(visit.start) : undefined;
  return {
    patientAppUrl: import.meta.env.VITE_APP_PATIENT_APP_URL,
    patientFirstName: visit.patientFirstName,
    patientLastName: visit.patientLastName,
    visitId: visit.visitId,
    locationName: visit.location?.name,
    locationReviewLink: visit.location?.extension?.find((ext) => ext.url === LOCATION_REVIEW_LINK_EXTENSION_URL)
      ?.valueUrl,
    bookingTime: start?.isValid ? start.toFormat('h:mm a') : undefined,
    officePhone: visit.officePhone,
    supportPhone: getSupportPhoneFor(visit.location?.name, visit.phonesByLocationName) || '',
  };
};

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

const VISIT_ONLY_TOKEN_IDS: readonly (typeof QUICK_TEXT_TOKEN_IDS)[number][] = [
  'paperwork-url',
  'ai-interview-url',
  'booking-time',
];

/** The quick texts the chat lists: none that need a value the chat doesn't have (a visit link, booking time, location). */
export const offeredQuickTexts = <T extends QuickTextQuickPickData>(quickPicks: T[], ctx: QuickTextsContext): T[] => {
  const missing = [
    ...(ctx.noVisit ? VISIT_ONLY_TOKEN_IDS : []),
    ...(ctx.noLinkVisit ? VISIT_ONLY_TOKEN_IDS : []),
    ...(ctx.noLocation ? ['office-phone', 'location-name', 'location-review-link', 'support-phone'] : []),
  ];
  return quickPicks.filter((quickPick) => !usesToken(quickPick, missing));
};

const usesToken = (quickPick: QuickTextQuickPickData, ids: readonly string[]): boolean =>
  ids.some((id) => `${quickPick.english} ${quickPick.spanish ?? ''}`.includes(`{{${id}}}`));

/** The chat's quick texts, offered and filled in. */
export const resolveOfferedQuickTexts = (
  quickPicks: QuickTextQuickPickData[],
  ctx: QuickTextsContext
): ResolvedQuickText[] => {
  const vars = buildQuickTextVariables(ctx);
  const link = ctx.linkVisitLocation;
  const linkVars =
    link &&
    buildQuickTextVariables({
      ...ctx,
      locationName: link.locationName,
      locationReviewLink: link.locationReviewLink,
      officePhone: link.officePhone,
      supportPhone: link.supportPhone,
    });
  return offeredQuickTexts(quickPicks, ctx).map((quickPick) =>
    resolveQuickText(quickPick, linkVars && usesToken(quickPick, VISIT_ONLY_TOKEN_IDS) ? linkVars : vars)
  );
};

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
