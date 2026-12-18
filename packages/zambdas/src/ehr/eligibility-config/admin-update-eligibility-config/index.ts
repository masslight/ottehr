import { APIGatewayProxyResult } from 'aws-lambda';
import {
  ELIGIBILITY_CONFIG_EDIT_ROLES,
  UpdateEligibilityConfigInputSchema,
} from 'utils/lib/types/api/eligibility-config/eligibility-config.types';
import { checkOrCreateM2MClientToken, getUserToken, requireUserWithRole } from '../../../shared/auth';
import { saveEligibilityConfig } from '../../../shared/eligibility-config';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { validateWithSchema } from '../../../shared/validation';

let m2mToken: string;

const ZAMBDA_NAME = 'admin-update-eligibility-config';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const { secrets, ...config } = validateWithSchema(UpdateEligibilityConfigInputSchema, input);

  await requireUserWithRole(getUserToken(input), secrets, ELIGIBILITY_CONFIG_EDIT_ROLES);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  await saveEligibilityConfig(oystehr, config);

  return { statusCode: 204, body: '' };
});
