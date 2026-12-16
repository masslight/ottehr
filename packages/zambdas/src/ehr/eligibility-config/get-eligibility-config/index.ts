import { APIGatewayProxyResult } from 'aws-lambda';
import { ELIGIBILITY_CONFIG_VIEW_ROLES } from 'utils/lib/types/api/eligibility-config/eligibility-config.types';
import { MISSING_REQUEST_SECRETS } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken, getUserToken, requireUserWithRole } from '../../../shared/auth';
import { getEligibilityConfigPayload } from '../../../shared/eligibility-config';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';

let m2mToken: string;

const ZAMBDA_NAME = 'get-eligibility-config';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const { secrets } = input;
  if (!secrets) throw MISSING_REQUEST_SECRETS;
  await requireUserWithRole(getUserToken(input), secrets, ELIGIBILITY_CONFIG_VIEW_ROLES);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  const config = await getEligibilityConfigPayload(oystehr);

  return { statusCode: 200, body: JSON.stringify(config) };
});
