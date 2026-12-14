import { User } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Encounter, EncounterParticipant, RelatedPerson } from 'fhir/r4b';
import { JSONPath } from 'jsonpath-plus';
import { getAppointmentResourceById } from 'utils/lib/fhir/appointments';
import { createOystehrClient } from 'utils/lib/helpers/helpers';
import { getSecret, SecretsKeys } from 'utils/lib/secrets';
import { CancelInviteParticipantRequestInput } from 'utils/lib/types/data/telemed/video-chat-invites.types';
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
export const index = wrapHandler('cancel-invite', async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const authorization = input.headers.Authorization;
  if (!authorization) {
    console.log('User is not authenticated yet');
    return lambdaResponse(401, { message: 'Unauthorized' });
  }

  console.group('validateRequestParameters');
  let validatedParameters: CancelInviteParticipantRequestInput;
  try {
    validatedParameters = validateRequestParameters(input);
  } catch (error: any) {
    console.log(error);
    return lambdaResponse(400, { message: error.message });
  }

  const { appointmentId, emailAddress, phoneNumber, secrets } = validatedParameters;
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
    return lambdaResponse(404, { message: 'Appointment is not found' });
  }

  if (!appointment.id) {
    throw new Error(`Appointment resource returned without id for appointment ${appointmentId}`);
  }

  const encounter = settledValueOrThrow(encounterResult);
  if (!encounter || !encounter.id) {
    throw new Error('Encounter not found.'); // 500
  }

  const relatedPersons: RelatedPerson[] = await searchInvitedParticipantResourcesByEncounterId(encounter.id, oystehr);
  const relatedPersonFoundByEmail = findParticipantByEmail(relatedPersons, emailAddress);
  if (relatedPersonFoundByEmail)
    console.log(`Found RelatedPerson for provided email: RelatedPerson/${relatedPersonFoundByEmail.id}`);
  const relatedPersonFoundByNumber = findParticipantByNumber(relatedPersons, phoneNumber);
  if (relatedPersonFoundByNumber)
    console.log(`Found RelatedPerson for provided number: RelatedPerson/${relatedPersonFoundByNumber.id}`);
  const relatedPerson = relatedPersonFoundByEmail || relatedPersonFoundByNumber;
  if (!relatedPerson) {
    console.log('Invite is not found.');
    return lambdaResponse(404, { message: 'Invite is not found.' });
  }

  const participants: EncounterParticipant[] = [...(encounter.participant ?? [])];
  const remainingParticipants = participants.filter(
    (p) => p.individual?.reference !== `RelatedPerson/${relatedPerson.id}`
  );
  console.log('Remaining participants:', remainingParticipants);

  await oystehr.fhir.patch<Encounter>({
    resourceType: 'Encounter',
    id: encounter.id,
    operations: [
      {
        op: 'replace',
        path: '/participant',
        value: remainingParticipants,
      },
    ],
  });

  return lambdaResponse(200, {});
});

function findParticipantByEmail(participants: RelatedPerson[], matchingEmail: string): RelatedPerson | undefined {
  return participants.find((p) => {
    const email = JSONPath({ path: '$.telecom[?(@.system == "email")].value', json: p })[0];
    return email === matchingEmail;
  });
}

function findParticipantByNumber(participants: RelatedPerson[], matchingNumber: string): RelatedPerson | undefined {
  return participants.find((p) => {
    const number = JSONPath({ path: '$.telecom[?(@.system == "sms")].value', json: p })[0];
    return number === matchingNumber;
  });
}
