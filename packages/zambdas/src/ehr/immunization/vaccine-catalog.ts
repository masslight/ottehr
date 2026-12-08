import Oystehr from '@oystehr/sdk';
import { Medication } from 'fhir/r4b';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { getMedicationName } from 'utils/lib/fhir/medication-administration';
import { getMedicationCvx, isVaccineCatalogMedication } from 'utils/lib/fhir/medication-inventory';
import {
  CVX_CODE_SYSTEM_URL,
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_CATALOG_ID_IDENTIFIER_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';

// The practice's vaccine catalog as the immunization order reads it: which vaccines can be ordered, and which
// catalog vaccine an order is for. The catalog itself is kept in Admin › Clinical › In-House Medications.

export interface CatalogVaccine {
  /** The catalog Medication's id. */
  id: string;
  name: string;
  cvx: string;
  active: boolean;
}

const toCatalogVaccine = (medication: Medication): CatalogVaccine[] => {
  const cvx = getMedicationCvx(medication);
  const name = getMedicationName(medication);
  if (!medication.id || !cvx || !name || !isVaccineCatalogMedication(medication)) return [];
  return [{ id: medication.id, name, cvx, active: medication.status === 'active' }];
};

/**
 * The catalog's vaccines, narrowed to one CVX code or to the active ones when asked. The config vaccines that
 * predate the catalog carry the vaccine type without a CVX code, and are never catalog vaccines.
 */
export async function getCatalogVaccines(
  oystehr: Oystehr,
  { cvx, activeOnly = false }: { cvx?: string; activeOnly?: boolean } = {}
): Promise<CatalogVaccine[]> {
  const medications = await getAllFhirSearchPages<Medication>(
    {
      resourceType: 'Medication',
      params: [
        { name: 'identifier', value: `${MEDICATION_TYPE_SYSTEM}|${INVENTORY_VACCINE_TYPE_CODE}` },
        ...(cvx ? [{ name: 'code', value: `${CVX_CODE_SYSTEM_URL}|${cvx}` }] : []),
        ...(activeOnly ? [{ name: 'status', value: 'active' }] : []),
      ],
    },
    oystehr
  );
  return medications
    .flatMap(toCatalogVaccine)
    .filter((vaccine) => (!cvx || vaccine.cvx === cvx) && (!activeOnly || vaccine.active));
}

export const vaccineNotInCatalogMessage = (name: string): string =>
  `"${name}" is not in the vaccine catalog, so it can't be ordered. ` +
  'An Administrator can add it in Admin › Clinical › In-House Medications.';

/**
 * Says on the order's own Medication which catalog vaccine the order is for: the catalog's active vaccine with the
 * order's CVX code. The catalog holds one vaccine per CVX code, so the code names it. Everything about stock reads
 * this link: the lots the Lot blank lists, the dose that comes off when the order is administered, and the dose that
 * goes back. A vaccine the catalog doesn't have, or has removed, can't be ordered.
 */
export async function linkOrderVaccineToCatalog(
  oystehr: Oystehr,
  orderMedication: Medication,
  vaccine: { cvx: string; name: string }
): Promise<void> {
  const [catalogVaccine] = await getCatalogVaccines(oystehr, { cvx: vaccine.cvx, activeOnly: true });
  if (!catalogVaccine) throw INVALID_INPUT_ERROR(vaccineNotInCatalogMessage(vaccine.name));
  orderMedication.identifier = [
    ...(orderMedication.identifier ?? []).filter(
      (identifier) => identifier.system !== MEDICATION_CATALOG_ID_IDENTIFIER_SYSTEM
    ),
    { system: MEDICATION_CATALOG_ID_IDENTIFIER_SYSTEM, value: catalogVaccine.id },
  ];
}
