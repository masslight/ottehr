import Oystehr from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { Encounter, Medication, MedicationAdministration } from 'fhir/r4b';
import { getEncounterLocationId } from 'utils/lib/fhir/encounter';
import { mapFhirToOrderStatus } from 'utils/lib/fhir/medication-administration';
import {
  AdministrationStockTarget,
  getMedicationInventoryConfig,
  getOrderCatalogMedicationId,
} from 'utils/lib/fhir/medication-inventory';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import {
  findInventoryLotsByNumber,
  getAdministrationStockEntries,
  writeAdministrationStockChanges,
} from '../../shared/medication-inventory';
import { getContainedMedication } from './common';

async function resolveVaccineStockTarget(
  oystehr: Oystehr,
  medicationAdministration: MedicationAdministration
): Promise<(AdministrationStockTarget & { lot: Medication }) | undefined> {
  const status = mapFhirToOrderStatus(medicationAdministration);
  if (status !== 'administered' && status !== 'administered-partly') return undefined;
  const vaccine = getContainedMedication(medicationAdministration);
  const catalogId = getOrderCatalogMedicationId(vaccine);
  const lotNumber = vaccine?.batch?.lotNumber?.trim();
  const encounterId = getIdFromReference(medicationAdministration.context?.reference, 'Encounter');
  if (!catalogId || !lotNumber || !encounterId) return undefined;

  const [encounter, catalog] = await Promise.all([
    oystehr.fhir.get<Encounter>({ resourceType: 'Encounter', id: encounterId }),
    oystehr.fhir.get<Medication>({ resourceType: 'Medication', id: catalogId }),
  ]);
  const locationId = getEncounterLocationId(encounter);
  if (!locationId || !getMedicationInventoryConfig(catalog)) return undefined;

  const sameNumber = await findInventoryLotsByNumber(oystehr, {
    catalogMedicationId: catalogId,
    locationId,
    lotNumber,
  });
  const expirationDate = vaccine?.batch?.expirationDate?.slice(0, 10);
  const candidates =
    sameNumber.length === 1
      ? sameNumber
      : sameNumber.filter((lot) => lot.batch?.expirationDate?.slice(0, 10) === expirationDate);
  const [lot] = candidates;
  if (candidates.length !== 1 || !lot.id) return undefined;
  return { lotId: lot.id, lot, items: 1 };
}

export async function syncVaccineStock(oystehr: Oystehr, orderId: string, performerReference: string): Promise<void> {
  try {
    const medicationAdministration = await oystehr.fhir.get<MedicationAdministration>({
      resourceType: 'MedicationAdministration',
      id: orderId,
    });
    const existing = await getAdministrationStockEntries(oystehr, orderId);
    const target = await resolveVaccineStockTarget(oystehr, medicationAdministration);
    await writeAdministrationStockChanges(oystehr, orderId, target, existing, performerReference);
  } catch (error) {
    console.error('Error syncing the vaccine stock of an immunization order:', error);
    captureException(error);
  }
}
