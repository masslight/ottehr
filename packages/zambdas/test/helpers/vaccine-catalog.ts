// A practice's vaccine catalog for unit tests of the immunization order: the order form's picker and the order
// endpoints read it with a Medication search.
import { Bundle, FhirResource, Medication } from 'fhir/r4b';
import { makeMedicationInventoryExtension } from 'utils/lib/fhir/medication-inventory';
import { VACCINE_DEFAULT_INVENTORY } from 'utils/lib/types/api/config/in-house-medications';
import {
  CVX_CODE_SYSTEM_URL,
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { findCvxVaccine } from 'utils/lib/types/data/immunization/vaccine-lookup';

/** The catalog entry of a list vaccine, as Admin › Clinical › In-House Medications creates it. */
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

/** The Medications a catalog search finds: narrowed by the searched CVX code and status, as the server narrows. */
export const searchCatalogVaccines = (
  catalog: Medication[],
  params: { name: string; value?: string }[] | undefined
): Medication[] => {
  const param = (name: string): string | undefined => params?.find((searched) => searched.name === name)?.value;
  const code = param('code');
  const status = param('status');
  return catalog.filter(
    (medication) =>
      (!code || code === `${CVX_CODE_SYSTEM_URL}|${medication.code?.coding?.[0]?.code}`) &&
      (!status || medication.status === status)
  );
};

/** One page holding everything, as `getAllFhirSearchPages` and `.unbundle()` read a search result. */
export const searchPage = <T extends FhirResource>(resources: T[]): Bundle<T> & { unbundle: () => T[] } => ({
  resourceType: 'Bundle',
  type: 'searchset',
  total: resources.length,
  entry: resources.map((resource) => ({ resource, search: { mode: 'match' as const } })),
  unbundle: () => resources,
});
