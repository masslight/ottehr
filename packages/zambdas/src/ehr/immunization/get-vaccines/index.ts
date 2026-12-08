import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { GetVaccinesResponse } from 'utils/lib/types/data/immunization/types';
import { checkOrCreateM2MClientToken } from '../../../shared/auth';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { getCatalogVaccines } from '../vaccine-catalog';

let m2mToken: string;

const ZAMBDA_NAME = 'get-vaccines';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const validatedParameters = validateRequestParameters(input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, validatedParameters.secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, validatedParameters.secrets);
  const response = await getVaccines(oystehr);
  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});

/**
 * The practice's active vaccines in the catalog (with a CVX code), by name. The config vaccines that predate the
 * catalog have no CVX and are left out; old orders keep their own copy of the name.
 * The search is fixed here: the request carries nothing.
 */
export async function getVaccines(oystehr: Oystehr): Promise<GetVaccinesResponse> {
  const vaccines = await getCatalogVaccines(oystehr, { activeOnly: true });
  return {
    vaccines: vaccines.map(({ id, name, cvx }) => ({ id, name, cvx })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

// The request takes no parameters; whatever the body holds is not read.
export function validateRequestParameters(input: ZambdaInput): Pick<ZambdaInput, 'secrets'> {
  return {
    secrets: input.secrets,
  };
}
