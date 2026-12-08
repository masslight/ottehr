import { APIGatewayProxyResult } from 'aws-lambda';
import { Communication, Device, Patient, Practitioner, RelatedPerson } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getMessageFromComm, getMessageHasBeenRead } from 'utils/lib/fhir/chat';
import { getFirstName, getFullestAvailableName, getLastName } from 'utils/lib/fhir/patient';
import { BRANDING_CONFIG } from 'utils/lib/ottehr-config/branding';
import { Secrets } from 'utils/lib/secrets';
import { GetConversationInput } from 'utils/lib/types/api/get-conversation.types';
import { getAuth0Token } from '../../shared/getAuth0Token';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { wrapHandler } from '../../shared/sentry';
import { dedupeCommunications, getSmsCommunications } from '../../shared/sms-conversation';
import { ZambdaInput } from '../../shared/types/common';

export interface GetConversationInputValidated extends GetConversationInput {
  secrets: Secrets;
}

interface ProtoConversationItem {
  id: string;
  sender: string;
  sentWhen: string;
  content: string;
  isRead: boolean;
  isFromPatient: boolean;
}

interface ConversationItem {
  id: string;
  sender: string;
  sentDay: string;
  sentTime: string;
  content: string;
  isRead: boolean;
  isFromPatient: boolean;
}

let oystehrToken: string;

export const index = wrapHandler('get-conversation', async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  console.group('validateRequestParameters');
  const validatedParameters = validateRequestParameters(input);
  const { patientId, timezone, secrets } = validatedParameters;
  console.groupEnd();
  if (!oystehrToken) {
    console.log('getting token');
    oystehrToken = await getAuth0Token(secrets);
  } else {
    console.log('already have token');
  }

  const oystehr = createClinicalOystehrClient(oystehrToken, secrets);

  const { sentMessages, receivedMessages } = await getSmsCommunications(patientId, oystehr);

  console.time('structure_conversation_data');
  const rpMap: Record<string, RelatedPerson> = {};
  const senderMap: Record<string, Device | Practitioner> = {};
  const patientMap: Record<string, Patient> = {};
  const sentCommunications: Communication[] = [];
  const receivedCommunications: Communication[] = [];

  sentMessages.forEach((resource) => {
    if (resource.resourceType === 'Communication') {
      sentCommunications.push(resource as Communication);
    } else if (resource.resourceType === 'Device' && resource.id) {
      senderMap[`Device/${resource.id}`] = resource as Device;
    } else if (resource.resourceType === 'Practitioner' && resource.id) {
      senderMap[`Practitioner/${resource.id}`] = resource as Practitioner;
    }
  });

  receivedMessages.forEach((resource) => {
    if (resource.resourceType === 'Communication') {
      receivedCommunications.push(resource as Communication);
    } else if (resource.resourceType === 'RelatedPerson' && resource.id) {
      rpMap[`RelatedPerson/${resource.id}`] = resource as RelatedPerson;
    } else if (resource.resourceType === 'Patient' && resource.id) {
      patientMap[`Patient/${resource.id}`] = resource as Patient;
    }
  });

  const dedupedSentMessages = dedupeCommunications(sentCommunications);

  console.log('sent messages found: ', dedupedSentMessages.length);
  console.log('received messages found: ', receivedCommunications.length);

  const sentItems: ProtoConversationItem[] = dedupedSentMessages.map((comm) => ({
    id: comm.id ?? '',
    content: getMessageFromComm(comm),
    isRead: true,
    sentWhen: comm.sent ?? '',
    sender: getSenderNameFromComm(comm, senderMap),
    isFromPatient: false,
  }));

  const receivedItems: ProtoConversationItem[] = receivedCommunications.map((comm) => ({
    id: comm.id ?? '',
    content: getMessageFromComm(comm),
    isRead: getMessageHasBeenRead(comm),
    sentWhen: comm.sent ?? '',
    sender: getPatientSenderNameFromComm(comm, rpMap, patientMap),
    isFromPatient: true,
  }));

  const allMessages: ConversationItem[] = [...sentItems, ...receivedItems]
    .sort((m1, m2) => {
      const time1 = DateTime.fromISO(m1.sentWhen);
      const time2 = DateTime.fromISO(m2.sentWhen);

      if (time1.equals(time2)) {
        return 0;
      }
      return time1 < time2 ? -1 : 1;
    })
    .map((message) => {
      const { id, sentWhen, content, isRead, sender, isFromPatient } = message;
      const dateTime = DateTime.fromISO(sentWhen).setZone(timezone);
      const sentDay = dateTime.toLocaleString(
        { day: 'numeric', month: 'numeric', year: '2-digit' },
        { locale: 'en-us' }
      );
      const sentTime = dateTime.toLocaleString({ timeStyle: 'short' }, { locale: 'en-us' });

      return {
        id,
        content,
        isRead,
        sender,
        sentDay,
        sentTime,
        isFromPatient,
      };
    });
  console.time('structure_conversation_data');

  console.log('messages to return: ', allMessages.length);

  return {
    statusCode: 200,
    body: JSON.stringify(allMessages),
  };
});

function validateRequestParameters(input: ZambdaInput): GetConversationInputValidated {
  if (!input.body) {
    throw new Error('No request body provided');
  }

  const { patientId, timezone } = JSON.parse(input.body);

  if (!patientId) {
    throw new Error('Field "patientId" is required');
  }

  if (!timezone) {
    throw new Error('Field "timezone" is required');
  }

  const now = DateTime.now().setZone(timezone);
  if (!now.isValid) {
    throw new Error(`Field "timezone" is invalid ${now.invalidExplanation ?? ''}`);
  }

  if (!input.secrets) {
    throw new Error('No secrets provided');
  }

  return {
    patientId,
    timezone,
    secrets: input.secrets,
  };
}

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
