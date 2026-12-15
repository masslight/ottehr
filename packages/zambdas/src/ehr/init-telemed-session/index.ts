import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Appointment, Encounter } from 'fhir/r4b';
import { Secrets } from 'utils/lib/secrets';
import { InitTelemedSessionResponse } from 'utils/lib/types/api/init-telemed-session/init-telemed-session.types';
import { MeetingData } from 'utils/lib/types/data/telemed/join-call.types';
import { z } from 'zod';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { createClinicalOystehrClient, getVideoRoomResourceExtension } from '../../shared/helpers';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { validateWithSchema } from '../../shared/validation';
import { createVideoRoom } from './video-room-creation';

export const InitTelemedSessionSchema = z.object({
  appointmentId: z.string().uuid(),
  userId: z.string().uuid(),
});

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let m2mToken: string;

const ZAMBDA_NAME = 'init-telemed-session';
export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  console.log('Validating input');
  const { appointmentId, secrets } = validateWithSchema(InitTelemedSessionSchema, input);

  console.log('Getting token');
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  console.log('token', m2mToken);

  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  console.log(`Getting appointment ${appointmentId}`);
  const { appointment, encounters } = await getAppointmentWithEncounters({ appointmentId, oystehr });

  const videoEncounter = encounters.find((enc) => Boolean(getVideoRoomResourceExtension(enc)));
  if (!videoEncounter) {
    throw new Error(`Appointment ${appointmentId} doesn't have virtual video encounter`);
  }
  console.log(`Creating video room`);
  const encounterResource = await createVideoRoom(appointment, videoEncounter, oystehr, m2mToken, secrets);
  console.log(`Encounter for video room id: ${encounterResource.id}`);
  if (!encounterResource.id) {
    throw new Error(`Video room encounter of appointment ${appointmentId} has no id`);
  }

  console.log(`Getting video room token`);
  const userToken: string = input.headers.Authorization.replace('Bearer ', '');
  const meetingData = await execJoinVideoRoomRequest(secrets, encounterResource.id, userToken);
  console.log(`Video room token received: ${meetingData}. Sending response to client`);

  const output: InitTelemedSessionResponse = {
    meetingData,
    encounterId: encounterResource.id,
  };
  return {
    body: JSON.stringify(output),
    statusCode: 200,
  };
});

async function getAppointmentWithEncounters({
  oystehr,
  appointmentId,
}: {
  appointmentId: Appointment['id'];
  oystehr: Oystehr;
}): Promise<{ appointment: Appointment; encounters: Encounter[] }> {
  const resources = (
    await oystehr.fhir.search<Appointment | Encounter>({
      resourceType: 'Appointment',
      params: [
        {
          name: '_id',
          value: appointmentId || '',
        },
        {
          name: '_revinclude',
          value: 'Encounter:appointment',
        },
      ],
    })
  ).unbundle();

  const fhirAppointment = resources.find((res) => res.resourceType === 'Appointment') as Appointment;

  const encounters = resources.filter(
    (resourceTemp) =>
      resourceTemp.resourceType === 'Encounter' &&
      (resourceTemp as Encounter).appointment?.[0].reference === `Appointment/${fhirAppointment.id}`
  ) as Encounter[];
  return { appointment: fhirAppointment, encounters };
}

const execJoinVideoRoomRequest = async (
  secrets: Secrets | null,
  encounterId: string,
  userToken: string
): Promise<MeetingData> => {
  /** HINT: for this request to work - user should have the role with access policy rules as described in
   * https://docs.oystehr.com/reference/get_telemed-token
   * Also user should be listed in Encounter.participants prop or other-participants extension
   * */
  // The caller joins as themselves, so the request is made with their token, not the zambda's.
  const callerClient = createClinicalOystehrClient(userToken, secrets);
  try {
    return (await callerClient.telemed.joinMeeting({ encounterId })) as MeetingData;
  } catch (error) {
    throw new Error(`Getting telemed token call failed: ${error instanceof Error ? error.message : error}`);
  }
};
