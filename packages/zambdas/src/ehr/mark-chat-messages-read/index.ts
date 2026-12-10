import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Coding, Communication, RelatedPerson } from 'fhir/r4b';
import { getMessageHasBeenRead, makeMessageReadStatusTag, ZAP_SMS_MEDIUM_CODE } from 'utils/lib/fhir/chat';
import {
  isVersionConflictError,
  makeOptimisticLockIfMatchHeader,
  withVersionConflictRetries,
} from 'utils/lib/fhir/helpers';
import { getPatchBinary, getPatchOperationForNewMetaTag } from 'utils/lib/fhir/resourcePatch';
import {
  MarkChatMessagesReadInputSchema,
  MarkChatMessagesReadResponse,
} from 'utils/lib/types/api/chat-messaging.types';
import { PATIENT_MESSAGE_CODE, PATIENT_MESSAGE_SYSTEM } from 'utils/lib/types/api/messaging.types';
import { APIError, PRECONDITION_FAILED } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken, getUser, getUserToken } from '../../shared/auth';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { lambdaResponse } from '../../shared/lambda';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';

const ZAMBDA_NAME = 'mark-chat-messages-read';

let m2mToken: string;

type MarkChatMessagesReadParams = ValidatedZambdaInput<typeof MarkChatMessagesReadInputSchema>;

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(MarkChatMessagesReadInputSchema, input);
  const user = await getUser(getUserToken(input), params.secrets);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, params.secrets);

  return lambdaResponse(200, await performEffect(oystehr, user.id, params));
});

// todo?: this could be recorded as AuditEvents instead, which would also drop the Communication search below (we
// only search to build the patch operations for the meta tags) and give a real actor and timestamp rather than the
// `userId-time` string in the tag's display. The readers of the tag would have to change with it:
// getMessageHasBeenRead (get-conversation, tracking board unread state) and get-chat-data's hasUnreadMessages, plus
// the existing tagged history. The original blocker was mapping Oystehr Users to FHIR Practitioners, which the
// browser could not do cheaply; this zambda already has the caller's User from the token, so doing that mapping here
// is now the easy part. Migrating from tags to AuditEvents should be fairly trivial once the readers are moved.
export const performEffect = async (
  oystehr: Oystehr,
  userId: string,
  params: MarkChatMessagesReadParams,
  timeRead: string = new Date().toISOString()
): Promise<MarkChatMessagesReadResponse> => {
  const { patientId, messageIds = [], sentUpTo } = params;

  const relatedPersonRefs = (
    await oystehr.fhir.search<RelatedPerson>({
      resourceType: 'RelatedPerson',
      params: [{ name: 'patient', value: `Patient/${patientId}` }],
    })
  )
    .unbundle()
    .filter((rp) => rp.id)
    .map((rp) => `RelatedPerson/${rp.id}`);
  if (relatedPersonRefs.length === 0) return { markedCount: 0 };

  const tag = makeMessageReadStatusTag({ userId, timeRead });
  let markedCount = 0;
  let namedIds = messageIds;
  for (;;) {
    // A conflict means another reader tagged one of these messages first. Re-reading on retry skips the
    // messages that are now read and tags the rest, since ChatModal doesn't retry a failed mark.
    const { marked, mayHaveMore } = await withVersionConflictRetries(() =>
      tagUnreadMessages(oystehr, relatedPersonRefs, { messageIds: namedIds, sentUpTo }, tag)
    );
    markedCount += marked;
    if (!mayHaveMore || marked === 0) break;
    namedIds = [];
  }
  return { markedCount };
};

export const UNREAD_BATCH_SIZE = 1000;

const tagUnreadMessages = async (
  oystehr: Oystehr,
  relatedPersonRefs: string[],
  { messageIds, sentUpTo }: { messageIds: string[]; sentUpTo?: string },
  tag: Coding
): Promise<{ marked: number; mayHaveMore: boolean }> => {
  const [named, unreadUpTo] = await Promise.all([
    messageIds.length > 0
      ? oystehr.fhir.search<Communication>({
          resourceType: 'Communication',
          params: [
            { name: '_id', value: messageIds.join(',') },
            { name: '_count', value: String(messageIds.length) },
          ],
        })
      : undefined,
    sentUpTo
      ? oystehr.fhir.search<Communication>({
          resourceType: 'Communication',
          params: [
            { name: 'sender', value: relatedPersonRefs.join(',') },
            { name: 'medium', value: ZAP_SMS_MEDIUM_CODE },
            { name: '_tag:not', value: `${PATIENT_MESSAGE_SYSTEM}|${PATIENT_MESSAGE_CODE}` },
            { name: 'sent', value: `le${new Date(sentUpTo).toISOString()}` },
            { name: '_count', value: String(UNREAD_BATCH_SIZE) },
          ],
        })
      : undefined,
  ]);
  const unreadUpToPage = unreadUpTo?.unbundle() ?? [];
  const mayHaveMore = unreadUpToPage.length >= UNREAD_BATCH_SIZE;
  const byId = new Map<string, Communication>();
  [...(named?.unbundle() ?? []), ...unreadUpToPage].forEach((comm) => {
    if (comm.id) byId.set(comm.id, comm);
  });
  const communications = Array.from(byId.values());

  const toTag = communications.filter(
    (comm) =>
      comm.id &&
      comm.sender?.reference &&
      relatedPersonRefs.includes(comm.sender.reference) &&
      !getMessageHasBeenRead(comm)
  );
  if (toTag.length === 0) return { marked: 0, mayHaveMore };

  let entries: { response?: { status?: string } }[] | undefined;
  try {
    ({ entry: entries } = await oystehr.fhir.transaction({
      requests: toTag.map((comm) =>
        getPatchBinary({
          resourceId: comm.id!,
          resourceType: 'Communication',
          patchOperations: [getPatchOperationForNewMetaTag(comm, tag)],
          ifMatch: makeOptimisticLockIfMatchHeader(comm),
        })
      ),
    }));
  } catch (error) {
    if (isVersionConflictError(error)) throw messagesChangedError();
    throw error;
  }

  const failures = toTag
    .map((comm, i) => ({ id: comm.id, status: entries?.[i]?.response?.status }))
    .filter(({ status }) => !status?.startsWith('2'));
  if (failures.length > 0) {
    if (failures.some(({ status }) => status?.startsWith('412'))) throw messagesChangedError();
    throw new Error(
      `Failed to mark ${failures.length} of ${toTag.length} messages read: ${failures
        .map(({ id, status }) => `${id} (${status ?? 'no response'})`)
        .join(', ')}`
    );
  }
  return { marked: toTag.length, mayHaveMore };
};

const messagesChangedError = (): APIError & { statusCode: number } => ({
  ...PRECONDITION_FAILED('Messages changed while being marked read, try again'),
  statusCode: 412,
});
