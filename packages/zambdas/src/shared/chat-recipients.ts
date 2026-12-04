import Oystehr from '@oystehr/sdk';
import { Person, RelatedPerson } from 'fhir/r4b';
import { PRIVATE_EXTENSION_BASE_URL } from 'utils/lib/fhir/constants';
import { getCoding } from 'utils/lib/fhir/helpers';
import { getSMSNumberForIndividual } from 'utils/lib/fhir/patient';
import { SMSRecipient } from 'utils/lib/types/api/messaging.types';
import { getPersonPhone } from '../ehr/patient-account/get-login-phone-numbers';

export const isUserRelatedPerson = (rp: RelatedPerson): boolean =>
  getCoding(rp.relationship, `${PRIVATE_EXTENSION_BASE_URL}/relationship`)?.code === 'user-relatedperson';

export const buildSmsRecipients = (
  relatedPersons: RelatedPerson[],
  phonesByRelatedPersonRef: Record<string, Set<string>>
): SMSRecipient[] => {
  const recipients = new Map<string, SMSRecipient>();
  relatedPersons.forEach((rp) => {
    const recipientResourceUri = `RelatedPerson/${rp.id}`;
    if (recipients.has(recipientResourceUri)) return;
    const phones = phonesByRelatedPersonRef[recipientResourceUri] ?? new Set<string>();
    const ownNumber = getSMSNumberForIndividual(rp);
    const smsNumber = ownNumber && phones.has(ownNumber) ? ownNumber : phones.values().next().value;
    if (smsNumber) recipients.set(recipientResourceUri, { recipientResourceUri, smsNumber });
  });
  return Array.from(recipients.values());
};

export interface ChatRecipients {
  relatedPersons: RelatedPerson[];
  recipients: SMSRecipient[];
}

export const getChatRecipients = async (oystehr: Oystehr, patientId: string): Promise<ChatRecipients> => {
  const resources = (
    await oystehr.fhir.search<RelatedPerson | Person>({
      resourceType: 'RelatedPerson',
      params: [
        { name: 'patient', value: `Patient/${patientId}` },
        { name: 'relationship', value: 'user-relatedperson' },
        { name: '_revinclude', value: 'Person:link' },
      ],
    })
  ).unbundle();

  const relatedPersons = resources.filter(
    (resource): resource is RelatedPerson =>
      resource.resourceType === 'RelatedPerson' &&
      Boolean(resource.id) &&
      resource.patient?.reference === `Patient/${patientId}` &&
      isUserRelatedPerson(resource)
  );

  const phonesByRelatedPersonRef: Record<string, Set<string>> = {};
  const addPhone = (ref: string, phone: string | undefined): void => {
    if (phone) (phonesByRelatedPersonRef[ref] ??= new Set<string>()).add(phone);
  };
  relatedPersons.forEach((rp) => addPhone(`RelatedPerson/${rp.id}`, getSMSNumberForIndividual(rp)));
  resources.forEach((resource) => {
    if (resource.resourceType !== 'Person') return;
    const phone = getPersonPhone(resource);
    resource.link?.forEach((link) => {
      const ref = link.target?.reference;
      if (ref?.startsWith('RelatedPerson/')) addPhone(ref, phone);
    });
  });

  return { relatedPersons, recipients: buildSmsRecipients(relatedPersons, phonesByRelatedPersonRef) };
};
