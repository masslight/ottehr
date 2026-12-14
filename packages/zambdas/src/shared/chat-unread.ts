import Oystehr from '@oystehr/sdk';
import { Communication, RelatedPerson } from 'fhir/r4b';
import { getChatContainsUnreadMessages, ZAP_SMS_MEDIUM_CODE } from 'utils/lib/fhir/chat';
import { PATIENT_MESSAGE_CODE, PATIENT_MESSAGE_SYSTEM } from 'utils/lib/types/api/messaging.types';

// Checks messages from every RelatedPerson of the patient, as get-conversation shows them, not only the
// user-relatedperson accounts we send to; otherwise a shown unread message would never be marked read.
export const getHasUnreadMessages = async (oystehr: Oystehr, patientId: string): Promise<boolean> => {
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
