import Oystehr from '@oystehr/sdk';
import { Communication, RelatedPerson } from 'fhir/r4b';
import {
  chunkThings,
  getChatContainsUnreadMessages,
  getMessageHasBeenRead,
  ZAP_SMS_MEDIUM_CODE,
} from 'utils/lib/fhir/chat';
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

const UNREAD_SEARCH_PATIENT_CHUNK = 100;
export const UNREAD_SEARCH_PAGE_SIZE = 200;

export const getPatientIdsWithUnreadMessages = async (oystehr: Oystehr, patientIds: string[]): Promise<Set<string>> => {
  const found = new Set<string>();
  const searchChunk = async (chunk: string[]): Promise<void> => {
    let remaining = chunk;
    while (remaining.length > 0) {
      const resources = (
        await oystehr.fhir.search<Communication | RelatedPerson>({
          resourceType: 'Communication',
          params: [
            { name: 'sender:RelatedPerson.patient', value: remaining.map((id) => `Patient/${id}`).join(',') },
            { name: 'medium', value: ZAP_SMS_MEDIUM_CODE },
            { name: '_tag:not', value: `${PATIENT_MESSAGE_SYSTEM}|${PATIENT_MESSAGE_CODE}` },
            { name: '_include', value: 'Communication:sender:RelatedPerson' },
            { name: '_count', value: String(UNREAD_SEARCH_PAGE_SIZE) },
          ],
        })
      ).unbundle();
      const patientOfSender = new Map(
        resources
          .filter((resource): resource is RelatedPerson => resource.resourceType === 'RelatedPerson')
          .map((rp) => [`RelatedPerson/${rp.id}`, rp.patient?.reference?.replace('Patient/', '')])
      );
      const messages = resources.filter(
        (resource): resource is Communication => resource.resourceType === 'Communication'
      );
      const foundNow = new Set(
        messages
          .filter((comm) => !getMessageHasBeenRead(comm))
          .map((comm) => patientOfSender.get(comm.sender?.reference ?? ''))
          .filter((id): id is string => Boolean(id) && remaining.includes(id!))
      );
      foundNow.forEach((id) => found.add(id));
      if (messages.length < UNREAD_SEARCH_PAGE_SIZE || foundNow.size === 0) return;
      remaining = remaining.filter((id) => !foundNow.has(id));
    }
  };
  await Promise.all(chunkThings(Array.from(new Set(patientIds)), UNREAD_SEARCH_PATIENT_CHUNK).map(searchChunk));
  return found;
};
