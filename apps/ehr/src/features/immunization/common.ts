import { RelatedPerson } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { getEmergencyContactSummary } from 'utils/lib/fhir/emergency-contact';
import { formatPhoneNumberDisplay } from 'utils/lib/helpers/helpers';
import { EMERGENCY_CONTACT_RELATIONSHIPS } from 'utils/lib/types/api/medication-administration.types';
import {
  AdministerImmunizationOrderRequest,
  ImmunizationEmergencyContact,
  ImmunizationOrder,
  VaccineFundingSourceWarning,
  VaccineStockWarnings,
} from 'utils/lib/types/data/immunization/types';
import { VACCINE_FUNDING_SOURCE_LABELS } from 'utils/lib/types/data/immunization/vaccine-funding-source';

export interface AdministrationType {
  type: AdministerImmunizationOrderRequest['type'];
  label: string;
}

export const ADMINISTERED: AdministrationType = {
  type: 'administered',
  label: 'Administered',
};

export const NOT_ADMINISTERED: AdministrationType = {
  type: 'administered-not',
  label: 'Not Administered',
};

export const PARTLY_ADMINISTERED: AdministrationType = {
  type: 'administered-partly',
  label: 'Partly Administered',
};

export function ordersRecentFirstComparator(orderA: ImmunizationOrder, orderB: ImmunizationOrder): number {
  return (
    DateTime.fromISO(orderB.details.orderedDateTime).toMillis() -
    DateTime.fromISO(orderA.details.orderedDateTime).toMillis()
  );
}

const joinEmergencyContactParts = (parts: (string | undefined)[]): string | undefined => {
  const filled = parts.map((part) => part?.trim()).filter(Boolean);
  return filled.length > 0 ? filled.join(' | ') : undefined;
};

export const formatPatientEmergencyContact = (relatedPerson: RelatedPerson | undefined): string | undefined => {
  if (!relatedPerson) return undefined;
  const { relationship, fullName, phone } = getEmergencyContactSummary(relatedPerson);
  return joinEmergencyContactParts([relationship, fullName, formatPhoneNumberDisplay(phone)]);
};

export const formatRecordedEmergencyContact = (
  contact: ImmunizationEmergencyContact | undefined
): string | undefined => {
  if (!contact) return undefined;
  return joinEmergencyContactParts([
    EMERGENCY_CONTACT_RELATIONSHIPS.find((relationship) => relationship.code === contact.relationship)?.display ??
      contact.relationship,
    contact.fullName,
    formatPhoneNumberDisplay(contact.mobile),
  ]);
};

export const fundingSourceWarningMessage = (warning: VaccineFundingSourceWarning): string => {
  const label = VACCINE_FUNDING_SOURCE_LABELS;
  if (warning.type === 'relabelled-lot') {
    return `Lot ${warning.lotNumber} was ${
      label[warning.takenAs]
    } stock when this dose was taken, but it is now recorded as ${
      label[warning.returnedAs]
    }. The dose was returned as ${label[warning.returnedAs]} stock.`;
  }
  return `The dose was returned to ${label[warning.returnedTo]} lot ${warning.lotNumber}, while ${
    label[warning.heldAs]
  } lot ${warning.lotNumber} at this location has ${warning.heldOnHand} on hand.`;
};

type OrderChange = 'saved' | 'deleted';

export const stockUpdateFailedMessage = (change: OrderChange): string =>
  `The order was ${change}, but the vaccine stock could not be updated. Check the lot in Inventory and adjust it if needed.`;

export const enqueueStockWarnings = (response: VaccineStockWarnings | undefined, change: OrderChange): void => {
  const messages = [
    ...(response?.stockUpdateFailed ? [stockUpdateFailedMessage(change)] : []),
    ...(response?.fundingSourceWarnings ?? []).map(fundingSourceWarningMessage),
  ];
  for (const message of messages) {
    enqueueSnackbar(message, { variant: 'warning', autoHideDuration: 12000 });
  }
};
