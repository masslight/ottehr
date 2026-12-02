import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { GetMessagingConfigResponse } from 'utils/lib/types/api/chat-messaging.types';
import { MISSING_REQUEST_SECRETS } from 'utils/lib/types/errors';
import { getUserToken } from '../../shared/auth';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { lambdaResponse } from '../../shared/lambda';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';

const ZAMBDA_NAME = 'get-messaging-config';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  if (!input.secrets) throw MISSING_REQUEST_SECRETS;
  const oystehr = createClinicalOystehrClient(getUserToken(input), input.secrets);
  return lambdaResponse(200, await performEffect(oystehr));
});

export const performEffect = async (oystehr: Oystehr): Promise<GetMessagingConfigResponse> => {
  try {
    const config = await oystehr.messaging.getMessagingConfig();
    return { isMessagingSetup: Boolean(config.transactionalSMSConfig || config.conversationConfig) };
  } catch (error) {
    // todo: the sdk reports an unconfigured messaging service as a 404 rather than an empty config
    if (error instanceof Oystehr.OystehrSdkError && error.code === 404) {
      return { isMessagingSetup: false };
    }
    throw error;
  }
};
