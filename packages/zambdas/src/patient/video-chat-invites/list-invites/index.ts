import { User } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { JSONPath } from 'jsonpath-plus';
import { getAppointmentResourceById } from 'utils/lib/fhir/appointments';
import { isTelemedAppointment } from 'utils/lib/fhir/moduleIdentification';
import { createOystehrClient } from 'utils/lib/helpers/helpers';
import { getSecret, SecretsKeys } from 'utils/lib/secrets';
import {
  ListInvitedParticipantsInput,
  ListInvitedParticipantsResponse,
} from 'utils/lib/types/data/telemed/video-chat-invites.types';
import { APPOINTMENT_NOT_FOUND_ERROR } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { getUser } from '../../../shared/auth';
import { getVideoEncounterForAppointment } from '../../../shared/encounters';
import { searchInvitedParticipantResourcesByEncounterId } from '../../../shared/fhir';
import { getAuth0Token } from '../../../shared/getAuth0Token';
import { lambdaResponse } from '../../../shared/lambda';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { validateRequestParameters } from './validateRequestParameters';

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let oystehrToken: string;
const ZAMBDA_NAME = 'telemed-list-invites';
export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const authorization = input.headers.Authorization;
  if (!authorization) {
    console.log('User is not authenticated yet');
    return lambdaResponse(401, { message: 'Unauthorized' });
  }

  console.group('validateRequestParameters');
  let validatedParameters: ListInvitedParticipantsInput;
  try {
    validatedParameters = validateRequestParameters(input);
  } catch (error: any) {
    console.log(error);
    return lambdaResponse(400, { message: error.message });
  }

  const { appointmentId, secrets } = validatedParameters;
  console.groupEnd();
  console.debug('validateRequestParameters success');

  let user: User;
  try {
    console.log('getting user');
    user = await getUser(authorization.replace('Bearer ', ''), secrets);
    console.log(`user: ${user.name}`);
  } catch (error) {
    console.log('getUser error:', error);
    return lambdaResponse(401, { message: 'Unauthorized' });
  }

  if (!oystehrToken) {
    console.log('getting m2m token for service calls');
    oystehrToken = await getAuth0Token(secrets); // keeping token externally for reuse
  } else {
    console.log('already have a token, no need to update');
  }

  const oystehr = createOystehrClient(
    oystehrToken,
    getSecret(SecretsKeys.FHIR_API, secrets),
    getSecret(SecretsKeys.PROJECT_API, secrets)
  );

  console.log(`getting appointment resource for id ${appointmentId}`);
  const [appointmentResult, encounterResult] = await Promise.allSettled([
    getAppointmentResourceById(appointmentId, oystehr),
    getVideoEncounterForAppointment(appointmentId, oystehr),
  ]);
  const appointment = settledValueOrThrow(appointmentResult);
  if (!appointment) {
    console.log('Appointment is not found');
    return lambdaResponse(404, APPOINTMENT_NOT_FOUND_ERROR);
  }

  if (!appointment.id) {
    throw new Error(`Appointment resource returned without id for appointment ${appointmentId}`);
  }

  const encounter = settledValueOrThrow(encounterResult);
  if (!encounter || !encounter.id) {
    if (isTelemedAppointment(appointment)) {
      throw new Error('Encounter not found.'); // 500
    }
    // e.g. an in-person appointment opened in the telemed waiting room
    console.log('Video encounter is not found');
    return lambdaResponse(404, APPOINTMENT_NOT_FOUND_ERROR);
  }

  const relatedPersons = await searchInvitedParticipantResourcesByEncounterId(encounter.id, oystehr);
  const participants = relatedPersons.map((r) => ({
    firstName: (r.name?.[0].given ?? []).join(' '),
    lastName: r.name?.[0].family ?? '',
    emailAddress: JSONPath({ path: '$.telecom[?(@.system == "email")].value', json: r })[0],
    phoneNumber: JSONPath({ path: '$.telecom[?(@.system == "phone")].value', json: r })[0]?.replace(
      /(\d{3})(\d{3})(\d{4})/,
      '($1) $2-$3'
    ), // parse number "1111111111" to "(111) 111-1111"
  }));

  const result: ListInvitedParticipantsResponse = { invites: participants };
  return lambdaResponse(200, result);
});
