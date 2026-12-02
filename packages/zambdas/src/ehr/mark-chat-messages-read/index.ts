import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Communication, RelatedPerson } from 'fhir/r4b';
import { makeMessageReadStatusTag } from 'utils/lib/fhir/chat';
import { getPatchBinary, getPatchOperationForNewMetaTag } from 'utils/lib/fhir/resourcePatch';
import {
  MarkChatMessagesReadInputSchema,
  MarkChatMessagesReadResponse,
} from 'utils/lib/types/api/chat-messaging.types';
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
  const { patientId, messageIds } = params;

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

  const communications = (
    await oystehr.fhir.search<Communication>({
      resourceType: 'Communication',
      params: [
        { name: '_id', value: messageIds.join(',') },
        { name: '_count', value: String(messageIds.length) },
      ],
    })
  ).unbundle();

  // Only messages this patient's RelatedPersons sent can be marked: the caller does not get to tag anything else.
  const toTag = communications.filter(
    (comm) => comm.id && comm.sender?.reference && relatedPersonRefs.includes(comm.sender.reference)
  );
  if (toTag.length === 0) return { markedCount: 0 };

  const tag = makeMessageReadStatusTag({ userId, timeRead });
  await oystehr.fhir.batch({
    requests: toTag.map((comm) =>
      getPatchBinary({
        resourceId: comm.id!,
        resourceType: 'Communication',
        patchOperations: [getPatchOperationForNewMetaTag(comm, tag)],
      })
    ),
  });
  return { markedCount: toTag.length };
};
