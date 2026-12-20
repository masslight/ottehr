import Oystehr from '@oystehr/sdk';
import { Communication, RelatedPerson } from 'fhir/r4b';
import { chunkThings, getMessageHasBeenRead, ZAP_SMS_MEDIUM_CODE } from 'utils/lib/fhir/chat';
import { PATIENT_MESSAGE_CODE, PATIENT_MESSAGE_SYSTEM } from 'utils/lib/types/api/messaging.types';

const UNREAD_SEARCH_PATIENT_CHUNK = 100;
export const UNREAD_SEARCH_PAGE_SIZE = 200;

export const getPatientIdsWithUnreadMessages = async (oystehr: Oystehr, patientIds: string[]): Promise<Set<string>> => {
  const found = new Set<string>();
  const searchChunk = async (chunk: string[]): Promise<void> => {
    let remaining = chunk;
    while (remaining.length > 0) {
      // Every result is unread, so one is enough to answer for a single patient.
      const pageSize = remaining.length === 1 ? 1 : UNREAD_SEARCH_PAGE_SIZE;
      const resources = (
        await oystehr.fhir.search<Communication | RelatedPerson>({
          resourceType: 'Communication',
          params: [
            { name: 'sender:RelatedPerson.patient', value: remaining.map((id) => `Patient/${id}`).join(',') },
            { name: 'medium', value: ZAP_SMS_MEDIUM_CODE },
            { name: '_tag:not', value: `${PATIENT_MESSAGE_SYSTEM}|${PATIENT_MESSAGE_CODE}` },
            { name: '_include', value: 'Communication:sender:RelatedPerson' },
            { name: '_count', value: String(pageSize) },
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
          .filter((id): id is string => id !== undefined && remaining.includes(id))
      );
      foundNow.forEach((id) => found.add(id));
      // A full page may be one patient's backlog hiding the others, so search again without those already found.
      if (messages.length < pageSize || foundNow.size === 0) return;
      remaining = remaining.filter((id) => !foundNow.has(id));
    }
  };
  await Promise.all(chunkThings(Array.from(new Set(patientIds)), UNREAD_SEARCH_PATIENT_CHUNK).map(searchChunk));
  return found;
};

export const getHasUnreadMessages = async (oystehr: Oystehr, patientId: string): Promise<boolean> =>
  (await getPatientIdsWithUnreadMessages(oystehr, [patientId])).has(patientId);
