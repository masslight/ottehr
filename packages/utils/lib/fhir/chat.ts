import Oystehr from '@oystehr/sdk';
import { Communication, RelatedPerson } from 'fhir/r4b';
import {
  EvolvePatientMessageStatus,
  PATIENT_MESSAGE_CODE,
  PATIENT_MESSAGE_SYSTEM,
  RelatedPersonMaps,
  SMSModel,
  SMSRecipient,
} from '../types/api/messaging.types';
import { getSMSNumberForIndividual } from './patient';

export const ZAP_SMS_MEDIUM_SYSTEM = 'http://terminology.hl7.org/CodeSystem/v3-ParticipationMode';
export const ZAP_SMS_MEDIUM_CODE = 'SMSWRIT';

export const OUTREACH_EMAIL_MEDIUM_CODING = {
  system: 'https://terminology.hl7.org/6.0.2/ValueSet-v3-ParticipationMode.html',
  code: 'EMAILWRIT',
  display: 'email',
};
// Persisted on every recorded outreach email. Not ottehrCodeSystemUrl('communication-category'), whose host differs.
export const OUTREACH_COMMUNICATION_CATEGORY_CODING = {
  system: 'https://ottehr.com/CodeSystem/communication-category',
  code: 'outreach',
  display: 'Patient Outreach',
};

export const getMessageFromComm = (communication: Communication): string => {
  if (communication.payload && communication.payload.length) {
    return communication.payload[0].contentString ?? '';
  }
  return '';
};

export const getMessageReadStatusFromComm = (communication: Communication): EvolvePatientMessageStatus | undefined => {
  return (
    (communication.meta?.tag?.find((tag) => {
      return tag.system === PATIENT_MESSAGE_SYSTEM && tag.code === 'read-by-staff';
    }) as EvolvePatientMessageStatus) || undefined
  );
};

export const getMessageHasBeenRead = (communication: Communication): boolean => {
  const sender = (communication.sender ?? { reference: 'Not/AnRP' }).reference;
  if (sender && sender.split('/')[0] === 'RelatedPerson') {
    return getMessageReadStatusFromComm(communication) !== undefined;
  }
  return true;
};

export const getChatContainsUnreadMessages = (chat: Communication[]): boolean => {
  // this should be defined but https://masslight.slack.com/archives/C065DM79L2H/p1711563326559649 says it might not be
  const readStatusList = (chat ?? []).map((comm) => getMessageHasBeenRead(comm));
  return readStatusList.find((stat) => stat === false) !== undefined;
};

export interface MakeEvolveMessageReadStatusInput {
  userId: string;
  timeRead: string;
}

export const makeMessageReadStatusTag = (input: MakeEvolveMessageReadStatusInput): EvolvePatientMessageStatus => {
  const { userId, timeRead } = input;
  return {
    system: PATIENT_MESSAGE_SYSTEM,
    code: PATIENT_MESSAGE_CODE,
    display: `${userId}-${timeRead}`,
  };
};

export const chunkThings = <T>(thingsToChunk: T[], chunkSize: number): T[][] => {
  const chunks: T[][] = [];

  for (let i = 0; i < thingsToChunk.length; i += chunkSize) {
    const chunk = thingsToChunk.slice(i, i + chunkSize);
    chunks.push(chunk);
  }

  return chunks;
};

export const initialsFromName = (name: string): string => {
  const parts = name.split(' ').flatMap((part) => {
    return (part.split('-') ?? []).map((subPart) => {
      return subPart.length ? subPart.charAt(0) : '';
    });
  });
  return parts.join('');
};

export function getUniquePhonesNumbers(allRps: RelatedPerson[]): string[] {
  const uniquePhoneNumbers: string[] = [];

  allRps.forEach((rp) => {
    const phone = getSMSNumberForIndividual(rp);
    if (phone && !uniquePhoneNumbers.includes(phone)) uniquePhoneNumbers.push(phone);
  });

  return uniquePhoneNumbers;
}

export const getCommunicationsAndSenders = async (
  oystehr: Oystehr,
  uniqueNumbers: string[]
): Promise<(Communication | RelatedPerson)[]> => {
  // // If there are no phone numbers, return empty array to avoid FHIR error
  if (uniqueNumbers.length === 0) {
    return [];
  }

  return (
    await oystehr.fhir.search<Communication | RelatedPerson>({
      resourceType: 'Communication',
      params: [
        { name: 'medium', value: ZAP_SMS_MEDIUM_CODE },
        { name: 'sender:RelatedPerson.telecom', value: uniqueNumbers.join(',') },
        { name: '_include', value: 'Communication:sender:RelatedPerson' },
      ],
    })
  ).unbundle();
};

export const getOutreachEmailCommunications = async (oystehr: Oystehr, patientId: string): Promise<Communication[]> => {
  const { system: categorySystem, code: categoryCode } = OUTREACH_COMMUNICATION_CATEGORY_CODING;
  const { system: mediumSystem, code: mediumCode } = OUTREACH_EMAIL_MEDIUM_CODING;
  return (
    await oystehr.fhir.search<Communication>({
      resourceType: 'Communication',
      params: [
        { name: 'subject', value: `Patient/${patientId}` },
        { name: 'category', value: `${categorySystem}|${categoryCode}` },
        { name: 'medium', value: `${mediumSystem}|${mediumCode}` },
        { name: '_sort', value: '-sent' },
        { name: '_count', value: '50' },
      ],
    })
  ).unbundle();
};

export const createSmsModel = (patientId: string, allRelatedPersonMaps: RelatedPersonMaps): SMSModel | undefined => {
  let rps: RelatedPerson[] = [];
  try {
    rps = allRelatedPersonMaps.rpsToPatientIdMap[patientId];
    const recipients = filterValidRecipients(rps);
    if (recipients.length) {
      const allCommunications = recipients.flatMap((recipient) => {
        return allRelatedPersonMaps.commsToRpRefMap[recipient.recipientResourceUri] ?? [];
      });
      return {
        hasUnreadMessages: getChatContainsUnreadMessages(allCommunications),
        recipients,
      };
    }
  } catch (e) {
    console.log('error building sms model: ', e);
    console.log('related persons value prior to error: ', rps);
  }
  return undefined;
};

function filterValidRecipients(relatedPersons: RelatedPerson[] = []): SMSRecipient[] {
  // some slack alerts suggest this could be undefined, but that would mean there are patients with no RP
  // or some bug preventing rp from being returned with the query
  return relatedPersons
    .map((rp) => {
      return {
        recipientResourceUri: rp.id ? `RelatedPerson/${rp.id}` : undefined,
        smsNumber: getSMSNumberForIndividual(rp),
      };
    })
    .filter((rec) => rec.recipientResourceUri !== undefined && rec.smsNumber !== undefined) as SMSRecipient[];
}
