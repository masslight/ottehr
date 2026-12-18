import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { GetChatUnreadStatusInputSchema, GetChatUnreadStatusResponse } from 'utils/lib/types/api/chat-data.types';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { getHasUnreadMessages } from '../../shared/chat-unread';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { lambdaResponse } from '../../shared/lambda';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';

const ZAMBDA_NAME = 'get-chat-unread-status';

let m2mToken: string;

type GetChatUnreadStatusParams = ValidatedZambdaInput<typeof GetChatUnreadStatusInputSchema>;

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(GetChatUnreadStatusInputSchema, input);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, params.secrets);

  return lambdaResponse(200, await performEffect(oystehr, params));
});

export const performEffect = async (
  oystehr: Oystehr,
  params: GetChatUnreadStatusParams
): Promise<GetChatUnreadStatusResponse> => ({
  hasUnreadMessages: await getHasUnreadMessages(oystehr, params.patientId),
});
