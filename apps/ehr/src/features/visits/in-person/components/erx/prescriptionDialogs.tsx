import { Patient } from 'fhir/r4b';
import { getAddressString } from 'utils/lib/fhir/helpers';
import { getPhoneNumberForIndividual } from 'utils/lib/fhir/patient';
import { formatPhoneNumberDisplay } from 'utils/lib/helpers/helpers';

/** The patient's address on one line and phone, as the eRx screens show them; each is undefined when missing. */
export const patientAddressAndPhone = (patient: Patient | undefined): { address?: string; phone?: string } => {
  const phone = patient && getPhoneNumberForIndividual(patient);
  return {
    address: getAddressString(patient?.address?.[0]) || undefined,
    phone: phone ? formatPhoneNumberDisplay(phone) : undefined,
  };
};
