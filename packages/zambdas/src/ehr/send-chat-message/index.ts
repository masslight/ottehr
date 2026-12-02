import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import {
  SendChatMessageInputSchema,
  SendChatMessageRecipientResult,
  SendChatMessageResponse,
} from 'utils/lib/types/api/chat-messaging.types';
import { RESOURCE_INCOMPLETE_FOR_OPERATION_ERROR } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken, getUserToken } from '../../shared/auth';
import { getChatRecipients } from '../../shared/chat-recipients';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { lambdaResponse } from '../../shared/lambda';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';

const ZAMBDA_NAME = 'send-chat-message';

let m2mToken: string;

type SendChatMessageParams = ValidatedZambdaInput<typeof SendChatMessageInputSchema>;

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(SendChatMessageInputSchema, input);
  const userToken = getUserToken(input);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  // Recipients are read with M2M, but the SMS is sent as the staff member so the Communication's sender is their
  // Practitioner, which is what get-conversation shows as the author.
  const fhirOystehr = createClinicalOystehrClient(m2mToken, params.secrets);
  const senderOystehr = createClinicalOystehrClient(userToken, params.secrets);

  return lambdaResponse(200, await performEffect(fhirOystehr, senderOystehr, params));
});

export const performEffect = async (
  fhirOystehr: Oystehr,
  senderOystehr: Oystehr,
  params: SendChatMessageParams
): Promise<SendChatMessageResponse> => {
  const { patientId, message } = params;
  const { recipients } = await getChatRecipients(fhirOystehr, patientId);
  if (recipients.length === 0) {
    throw RESOURCE_INCOMPLETE_FOR_OPERATION_ERROR('Patient has no SMS recipients');
  }

  const outputs = await Promise.allSettled(
    recipients.map((recipient) =>
      senderOystehr.transactionalSMS.send({ message, resource: recipient.recipientResourceUri })
    )
  );

  const results = outputs.map((output, index): SendChatMessageRecipientResult => {
    const { recipientResourceUri } = recipients[index];
    if (output.status === 'fulfilled' && output.value.resourceId) {
      return { recipientResourceUri, communicationId: output.value.resourceId };
    }
    return { recipientResourceUri, error: describeSendError(output.status === 'rejected' ? output.reason : undefined) };
  });

  console.log(
    `send-chat-message for Patient/${patientId}:`,
    results.map((r) => `${r.recipientResourceUri} -> ${r.communicationId ?? `failed (${r.error})`}`).join('; ')
  );

  if (!results.some((r) => r.communicationId)) {
    throw new Error(`Message send failed: ${results[0].error}`);
  }
  return { results };
};

const describeSendError = (reason: unknown): string => {
  if (reason instanceof Oystehr.OystehrSdkError) return `${reason.code}: ${reason.message}`;
  if (reason instanceof Error) return reason.message;
  return reason === undefined ? 'no Communication id returned' : String(reason);
};
