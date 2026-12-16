import { APIGatewayProxyResult } from 'aws-lambda';
import { getTelemedLocations } from 'utils/lib/fhir/location';
import { createOystehrClient } from 'utils/lib/helpers/helpers';
import { getSecret, SecretsKeys } from 'utils/lib/secrets';
import { GetTelemedLocationsResponse } from 'utils/lib/types/data/telemed/get-telemed-locations.types';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
let oystehrToken: string;
const ZAMBDA_NAME = 'get-telemed-locations';
export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const fhirAPI = getSecret(SecretsKeys.FHIR_API, input.secrets);
  const projectAPI = getSecret(SecretsKeys.PROJECT_API, input.secrets);

  oystehrToken = await checkOrCreateM2MClientToken(oystehrToken, input.secrets);

  const oystehr = createOystehrClient(oystehrToken, fhirAPI, projectAPI);

  const telemedLocations = await getTelemedLocations(oystehr);

  if (!telemedLocations) {
    return {
      statusCode: 200,
      body: JSON.stringify({ locations: [] }),
    };
  }

  const response: GetTelemedLocationsResponse = {
    locations: telemedLocations,
  };

  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});
