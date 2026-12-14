import Oystehr, { User } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Appointment, Coding, Encounter, PractitionerRole } from 'fhir/r4b';
import { userMe } from 'utils/lib/auth/user-me.helper';
import {
  AssignPractitionerInputValidated,
  AssignPractitionerResponse,
} from 'utils/lib/types/api/assign-practitioner/assign-practitioner.types';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { getVisitResources } from '../../shared/practitioner/helpers';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { assignPractitionerIfPossible } from './helpers/helpers';
import { validateRequestParameters } from './validateRequestParameters';
let m2mToken: string;

export const index = wrapHandler('assign-practitioner', async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const validatedParameters = validateRequestParameters(input);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, validatedParameters.secrets);

  const oystehr = createClinicalOystehrClient(m2mToken, validatedParameters.secrets);
  console.log('Created Oystehr client');

  const validatedData = await complexValidation(oystehr, validatedParameters);

  const response = await performEffect(oystehr, validatedData);
  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});

export const complexValidation = async (
  oystehr: Oystehr,
  params: AssignPractitionerInputValidated
): Promise<{
  encounter: Encounter;
  appointment: Appointment;
  practitionerRole?: PractitionerRole;
  practitionerId: string;
  userRole: Coding[];
  user: User;
}> => {
  const { encounterId, practitionerId, userRole } = params;
  // todo: query practitionerRole array for this practitioner and determine if any matches for the encounter location

  const [visitResourcesResult, userResult] = await Promise.allSettled([
    getVisitResources(oystehr, encounterId),
    userMe(params.userToken, params.secrets),
  ]);
  const visitResources = settledValueOrThrow(visitResourcesResult);
  if (!visitResources) {
    throw new Error(`Visit resources are not properly defined for encounter ${encounterId}`);
  }

  const { encounter, appointment } = visitResources;

  if (!encounter?.id) throw new Error('Encounter not found');

  return {
    encounter,
    appointment,
    practitionerId,
    userRole,
    user: settledValueOrThrow(userResult),
  };
};

export const performEffect = async (
  oystehr: Oystehr,
  validatedData: {
    encounter: Encounter;
    appointment: Appointment;
    practitionerId: string;
    userRole: Coding[];
    user: User;
  }
): Promise<AssignPractitionerResponse> => {
  const { encounter, appointment, practitionerId, userRole, user } = validatedData;

  await assignPractitionerIfPossible(oystehr, encounter, appointment, practitionerId, userRole, user);

  return {
    message: `Successfully assigned practitioner with ID ${practitionerId} to encounter ${encounter.id}.`,
  };
};
