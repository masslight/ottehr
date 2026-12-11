import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Communication, Device, Patient, Practitioner, RelatedPerson } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getMessageFromComm, getMessageHasBeenRead } from 'utils/lib/fhir/chat';
import { getFirstName, getFullestAvailableName, getLastName } from 'utils/lib/fhir/patient';
import { BRANDING_CONFIG } from 'utils/lib/ottehr-config/branding';
import {
  GET_CONVERSATION_DEFAULT_PAGE_SIZE,
  GetConversationInputSchema,
  GetConversationPage,
  GetConversationZambdaOutput,
  isGetConversationPageRequest,
} from 'utils/lib/types/api/get-conversation.types';
import { ConversationMessage } from 'utils/lib/types/api/messaging.types';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { wrapHandler } from '../../shared/sentry';
import { getSmsCommunications, getSmsCommunicationsPage, SmsCommunications } from '../../shared/sms-conversation';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';

type GetConversationParams = ValidatedZambdaInput<typeof GetConversationInputSchema>;

let m2mToken: string;

export const index = wrapHandler('get-conversation', async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(GetConversationInputSchema, input);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, params.secrets);

  return { statusCode: 200, body: JSON.stringify(await performEffect(oystehr, params)) };
});

export const performEffect = async (
  oystehr: Oystehr,
  params: GetConversationParams
): Promise<GetConversationZambdaOutput | GetConversationPage> => {
  const { patientId, timezone, before, after, limit = GET_CONVERSATION_DEFAULT_PAGE_SIZE } = params;

  if (!isGetConversationPageRequest(params)) {
    const messages = toConversationMessages(await getSmsCommunications(patientId, oystehr), timezone);
    console.log('messages to return: ', messages.length);
    return messages;
  }

  const page = await getSmsCommunicationsPage(patientId, oystehr, after ? { after } : { before, limit });
  const messages = toConversationMessages(page, timezone, page.sendIdsById);
  console.log('messages to return: ', messages.length, page.nextCursor ? 'with older messages' : '');
  return { messages, ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}) };
};

const toConversationMessages = (
  { sentMessages, receivedMessages, senders }: SmsCommunications,
  timezone: string,
  sendIdsById: Record<string, string[]> = {}
): ConversationMessage[] => {
  const rpMap: Record<string, RelatedPerson> = {};
  const senderMap: Record<string, Device | Practitioner> = {};
  const patientMap: Record<string, Patient> = {};

  senders.forEach((resource) => {
    if (!resource.id) {
      return;
    }
    if (resource.resourceType === 'RelatedPerson') {
      rpMap[`RelatedPerson/${resource.id}`] = resource;
    } else if (resource.resourceType === 'Patient') {
      patientMap[`Patient/${resource.id}`] = resource;
    } else {
      senderMap[`${resource.resourceType}/${resource.id}`] = resource;
    }
  });

  const toMessage = (comm: Communication, isFromPatient: boolean): ConversationMessage => {
    const sentAt = comm.sent ?? '';
    const dateTime = DateTime.fromISO(sentAt).setZone(timezone);
    const sendIds = comm.id ? sendIdsById[comm.id] : undefined;
    return {
      id: comm.id ?? '',
      content: getMessageFromComm(comm),
      isRead: isFromPatient ? getMessageHasBeenRead(comm) : true,
      sender: isFromPatient
        ? getPatientSenderNameFromComm(comm, rpMap, patientMap)
        : getSenderNameFromComm(comm, senderMap),
      sentAt,
      sentDay: dateTime.toLocaleString({ day: 'numeric', month: 'numeric', year: '2-digit' }, { locale: 'en-us' }),
      sentTime: dateTime.toLocaleString({ timeStyle: 'short' }, { locale: 'en-us' }),
      isFromPatient,
      ...(!isFromPatient && sendIds ? { sendIds } : {}),
    };
  };

  return [
    ...sentMessages.map((comm) => toMessage(comm, false)),
    ...receivedMessages.map((comm) => toMessage(comm, true)),
  ].sort((m1, m2) => new Date(m1.sentAt).getTime() - new Date(m2.sentAt).getTime());
};

const getPatientSenderNameFromComm = (
  communication: Communication,
  rpMap: Record<string, RelatedPerson>,
  patientMap: Record<string, Patient>
): string => {
  const senderRef = communication.sender?.reference;
  if (senderRef && rpMap[senderRef]) {
    const parent = rpMap[senderRef] as RelatedPerson;
    const patient = patientMap[parent.patient.reference ?? ''];

    let firstName = getFirstName(patient);
    let lastName = getLastName(patient);

    if (firstName && lastName) {
      return `${firstName} ${lastName}`;
    } else if (patient) {
      firstName = getFirstName(parent);
      lastName = getLastName(parent);
    }

    if (firstName && lastName) {
      return `${firstName} ${lastName}`;
    } else if (firstName) {
      return firstName;
    } else if (lastName) {
      return lastName;
    }
  }
  return 'Patient, Parent or Guardian';
};

const getSenderNameFromComm = (communication: Communication, map: Record<string, Device | Practitioner>): string => {
  const senderRef = communication.sender?.reference;
  if (senderRef && map[senderRef]) {
    const resource = map[senderRef];

    if (resource.resourceType === 'Device') {
      return 'Automated Message';
    } else {
      const practitioner = resource as Practitioner;

      const name = getFullestAvailableName(practitioner);
      if (name) {
        return name;
      }
    }
  }
  return `${BRANDING_CONFIG.projectName} Team`;
};
