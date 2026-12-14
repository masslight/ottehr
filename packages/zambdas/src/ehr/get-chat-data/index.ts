import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Appointment, Communication, Encounter, Location, RelatedPerson } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getChatContainsUnreadMessages, ZAP_SMS_MEDIUM_CODE } from 'utils/lib/fhir/chat';
import { LOCATION_REVIEW_LINK_EXTENSION_URL, TIMEZONE_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { standardizePhoneNumber } from 'utils/lib/helpers/helpers';
import { ChatVisitData, GetChatDataInputSchema, GetChatDataResponse } from 'utils/lib/types/api/chat-data.types';
import { PATIENT_MESSAGE_CODE, PATIENT_MESSAGE_SYSTEM } from 'utils/lib/types/api/messaging.types';
import { LOCATION_SUPPORT_PHONE_EXTENSION_URL } from 'utils/lib/utils/support-dialog';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { getChatRecipients } from '../../shared/chat-recipients';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { lambdaResponse } from '../../shared/lambda';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';

const ZAMBDA_NAME = 'get-chat-data';

let m2mToken: string;

type GetChatDataParams = ValidatedZambdaInput<typeof GetChatDataInputSchema>;

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(GetChatDataInputSchema, input);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, params.secrets);

  return lambdaResponse(200, await performEffect(oystehr, params));
});

export const performEffect = async (oystehr: Oystehr, params: GetChatDataParams): Promise<GetChatDataResponse> => {
  const { patientId, encounterId } = params;
  const [{ recipients }, hasUnreadMessages, visit] = await Promise.all([
    getChatRecipients(oystehr, patientId),
    getHasUnreadMessages(oystehr, patientId),
    encounterId ? getVisitData(oystehr, patientId, encounterId) : undefined,
  ]);
  return { recipients, hasUnreadMessages, ...(visit ? { visit } : {}) };
};

// Checks messages from every RelatedPerson of the patient, as get-conversation shows them, not only the
// user-relatedperson accounts we send to; otherwise a shown unread message would never be marked read.
const getHasUnreadMessages = async (oystehr: Oystehr, patientId: string): Promise<boolean> => {
  const relatedPersons = (
    await oystehr.fhir.search<RelatedPerson>({
      resourceType: 'RelatedPerson',
      params: [{ name: 'patient', value: `Patient/${patientId}` }],
    })
  )
    .unbundle()
    .filter((rp) => rp.id);
  if (relatedPersons.length === 0) return false;
  const unread = (
    await oystehr.fhir.search<Communication>({
      resourceType: 'Communication',
      params: [
        { name: 'sender', value: relatedPersons.map((rp) => `RelatedPerson/${rp.id}`).join(',') },
        { name: 'medium', value: ZAP_SMS_MEDIUM_CODE },
        { name: '_tag:not', value: `${PATIENT_MESSAGE_SYSTEM}|${PATIENT_MESSAGE_CODE}` },
        { name: '_count', value: '1' },
      ],
    })
  ).unbundle();
  return getChatContainsUnreadMessages(unread);
};

const getVisitData = async (
  oystehr: Oystehr,
  patientId: string,
  encounterId: string
): Promise<ChatVisitData | undefined> => {
  const resources = (
    await oystehr.fhir.search<Encounter | Appointment | Location>({
      resourceType: 'Encounter',
      params: [
        { name: '_id', value: encounterId },
        { name: '_include', value: 'Encounter:location' },
        { name: '_include', value: 'Encounter:appointment' },
      ],
    })
  ).unbundle();

  // The encounter must be this patient's, so a caller can't read another patient's visit through this endpoint.
  const encounter = resources.find((r): r is Encounter => r.resourceType === 'Encounter');
  if (encounter?.subject?.reference !== `Patient/${patientId}`) return undefined;

  const location = resources.find((r): r is Location => r.resourceType === 'Location');
  const appointment = resources.find((r): r is Appointment => r.resourceType === 'Appointment');

  return {
    bookingTime: formatBookingTime(appointment?.start, location),
    locationName: location?.name,
    locationReviewLink: location?.extension?.find((ext) => ext.url === LOCATION_REVIEW_LINK_EXTENSION_URL)?.valueUrl,
    officePhone: standardizePhoneNumber(location?.telecom?.find((t) => t.system === 'phone')?.value),
    supportPhone: location?.extension?.find((ext) => ext.url === LOCATION_SUPPORT_PHONE_EXTENSION_URL)?.valueString,
  };
};

const formatBookingTime = (start: string | undefined, location: Location | undefined): string | undefined => {
  const timezone = location?.extension?.find((ext) => ext.url === TIMEZONE_EXTENSION_URL)?.valueString;
  if (!start || !timezone) return undefined;
  const zoned = DateTime.fromISO(start).setZone(timezone);
  return zoned.isValid ? zoned.toFormat('h:mm a') : undefined;
};
