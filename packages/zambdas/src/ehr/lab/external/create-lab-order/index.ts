import { APIGatewayProxyResult } from 'aws-lambda';
import { Practitioner } from 'fhir/r4b';
import { getAttendingPractitionerId } from 'utils/lib/fhir/practitioners';
import { getSecret, SecretsKeys } from 'utils/lib/secrets';
import { CreateLabOrderZambdaOutput } from 'utils/lib/types/data/labs/labs.types';
import { EXTERNAL_LAB_ERROR } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken } from '../../../../shared/auth';
import { createClinicalOystehrClient } from '../../../../shared/helpers';
import { getMyPractitionerId } from '../../../../shared/practitioners';
import { wrapHandler } from '../../../../shared/sentry';
import { ZambdaInput } from '../../../../shared/types/common';
import { assertVisitAllowsOrders } from '../../../easy-chart-shared/visit-lock';
import { buildExternalLabOrderRequests } from './build-order';
import { validateRequestParameters } from './validateRequestParameters';

let m2mToken: string;
const ZAMBDA_NAME = 'create-lab-order';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  console.group('validateRequestParameters');
  const validatedParameters = validateRequestParameters(input);
  const {
    dx,
    encounter, // why do we send the whole encounter? can probably just do the id and grab the resource later
    orderableItems,
    psc,
    secrets,
    orderingLocation: modifiedOrderingLocation,
    selectedPaymentMethod,
    clinicalInfoNoteByUser,
    isStat,
  } = validatedParameters;
  console.groupEnd();
  console.debug('validateRequestParameters success');

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  // Resolved from the stored visit, not the client-supplied Encounter, so a stale assignment can't pass.
  if (encounter.id) await assertVisitAllowsOrders(oystehr, encounter.id, ZAMBDA_NAME);

  const userToken = input.headers.Authorization.replace('Bearer ', '');
  let curUserPractitionerId: string | undefined;
  try {
    curUserPractitionerId = await getMyPractitionerId(userToken, secrets);
  } catch {
    throw EXTERNAL_LAB_ERROR(
      'Resource configuration error - user creating this external lab order must have a Practitioner resource linked'
    );
  }
  const currentUserPractitioner = await oystehr.fhir.get<Practitioner>({
    resourceType: 'Practitioner',
    id: curUserPractitionerId,
  });

  console.log('>>> this is the encounter,', JSON.stringify(encounter, undefined, 2));
  const attendingPractitionerId = getAttendingPractitionerId(encounter);

  if (!attendingPractitionerId) {
    // this should never happen since theres also a validation on the front end that you cannot submit without one
    throw EXTERNAL_LAB_ERROR(
      'Resource configuration error - this encounter does not have an attending practitioner linked'
    );
  }

  const clientOrgId = getSecret(SecretsKeys.ORGANIZATION_ID, secrets);

  const requests = await buildExternalLabOrderRequests({
    oystehr,
    dx,
    encounter,
    orderableItems,
    psc,
    orderingLocation: modifiedOrderingLocation,
    selectedPaymentMethod,
    clinicalInfoNoteByUser,
    currentUserPractitioner,
    attendingPractitionerId,
    clientOrgId,
    isStat,
  });

  console.log('making transaction request', JSON.stringify(requests));
  await oystehr.fhir.transaction({ requests });

  const response: CreateLabOrderZambdaOutput = {};

  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});
