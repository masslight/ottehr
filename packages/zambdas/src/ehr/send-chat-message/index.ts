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
    if (output.status === 'fulfilled') {
      return { recipientResourceUri, communicationId: output.value.resourceId };
    }
    return { recipientResourceUri, error: describeSendError(output.reason) };
  });

  console.log(
    `send-chat-message for Patient/${patientId}:`,
    results.map((r) => `${r.recipientResourceUri} -> ${describeResult(r)}`).join('; ')
  );

  if (results.every((r) => r.error)) {
    throw new Error(`Message send failed: ${results[0].error}`);
  }
  return { results };
};

const describeResult = (result: SendChatMessageRecipientResult): string => {
  if (result.error) return `failed (${result.error})`;
  return result.communicationId ?? 'sent, no Communication id';
};

const describeSendError = (reason: unknown): string => {
  if (reason instanceof Oystehr.OystehrSdkError) return `${reason.code}: ${reason.message}`;
  if (reason instanceof Error) return reason.message;
  return String(reason);
};
