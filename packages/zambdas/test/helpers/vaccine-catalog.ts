import { Medication } from 'fhir/r4b';
import { makeMedicationInventoryExtension } from 'utils/lib/fhir/medication-inventory';
import { VACCINE_DEFAULT_INVENTORY } from 'utils/lib/types/api/config/in-house-medications';
import {
  CVX_CODE_SYSTEM_URL,
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { findCvxVaccine } from 'utils/lib/types/data/immunization/vaccine-lookup';

export const makeCatalogVaccine = (
  cvx: string,
  { id = `catalog-${cvx}`, status = 'active' }: { id?: string; status?: Medication['status'] } = {}
): Medication & { id: string } => {
  const vaccine = findCvxVaccine(cvx);
  if (!vaccine) throw new Error(`CVX ${cvx} is not in the vaccine list`);
  return {
    resourceType: 'Medication',
    id,
    status,
    identifier: [
      { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_VACCINE_TYPE_CODE },
      { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: vaccine.name },
    ],
    code: { coding: [{ system: CVX_CODE_SYSTEM_URL, code: vaccine.cvx, display: vaccine.fullName }] },
    extension: [makeMedicationInventoryExtension(VACCINE_DEFAULT_INVENTORY)],
  };
};

export const readCatalogEntry = (catalog: Medication[], id: string): Medication => {
  const entry = catalog.find((medication) => medication.id === id);
  if (!entry) throw Object.assign(new Error(`Medication/${id} not found`), { code: 404 });
  return entry;
};
