import Oystehr from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { Encounter, Medication, MedicationAdministration, Observation } from 'fhir/r4b';
import { getEncounterLocationId } from 'utils/lib/fhir/encounter';
import { withVersionConflictRetries } from 'utils/lib/fhir/helpers';
import { mapFhirToOrderStatus } from 'utils/lib/fhir/medication-administration';
import {
  AdministrationStockTarget,
  getMedicationInventoryConfig,
  getOrderCatalogMedicationId,
  parseInventoryLot,
  parseInventoryStockEntry,
} from 'utils/lib/fhir/medication-inventory';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { InventoryStockEntry } from 'utils/lib/types/api/config/in-house-medications';
import { VaccineFundingSourceWarning, VaccineStockWarnings } from 'utils/lib/types/data/immunization/types';
import {
  administrationLotKey,
  findFundingSourceConflict,
  findInventoryLotsByNumber,
  getAdministrationStockEntries,
  getHeldLotIds,
  writeAdministrationStockChanges,
} from '../../shared/medication-inventory';
import { getContainedMedication } from './common';

async function resolveVaccineStockTarget(
  oystehr: Oystehr,
  medicationAdministration: MedicationAdministration,
  heldLotIds: string[]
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
  const held = sameNumber.filter((lot) => lot.id && heldLotIds.includes(lot.id));
  const matching =
    sameNumber.length === 1
      ? sameNumber
      : sameNumber.filter((lot) => lot.batch?.expirationDate?.slice(0, 10) === expirationDate);
  const candidates = held.length === 1 ? held : matching;
  const [lot] = candidates;
  if (candidates.length !== 1 || !lot.id) return undefined;
  return { lotId: lot.id, lot, items: 1 };
}

async function fundingSourceWarnings(
  oystehr: Oystehr,
  written: { entry: Observation; lot: Medication },
  existing: InventoryStockEntry[]
): Promise<VaccineFundingSourceWarning[]> {
  const entry = parseInventoryStockEntry(written.entry);
  const lot = parseInventoryLot(written.lot);
  if (entry?.type !== 'administration-reversed' || !lot?.fundingSource) return [];
  const returnedAs = lot.fundingSource;
  const takenAs = existing.find((taken) => taken.id === entry.reversesEntryId)?.fundingSource;
  const warnings: VaccineFundingSourceWarning[] =
    takenAs && takenAs !== returnedAs
      ? [{ type: 'relabelled-lot', lotNumber: lot.lotNumber, takenAs, returnedAs }]
      : [];
  if (lot.onHand <= 0) return warnings;

  const sameNumber = await findInventoryLotsByNumber(oystehr, {
    catalogMedicationId: lot.catalogMedicationId,
    locationId: lot.locationId,
    lotNumber: lot.lotNumber,
  });
  const held = findFundingSourceConflict(sameNumber, returnedAs);
  if (!held?.fundingSource) return warnings;
  return [
    ...warnings,
    {
      type: 'mixed-stock',
      lotNumber: lot.lotNumber,
      returnedTo: returnedAs,
      heldAs: held.fundingSource,
      heldOnHand: held.onHand,
    },
  ];
}

export async function syncVaccineStock(
  oystehr: Oystehr,
  orderId: string,
  performerReference: string,
  previousLotKey?: string
): Promise<VaccineStockWarnings> {
  try {
    const { written, existing } = await withVersionConflictRetries(
      async () => {
        const medicationAdministration = await oystehr.fhir.get<MedicationAdministration>({
          resourceType: 'MedicationAdministration',
          id: orderId,
        });
        const existing = await getAdministrationStockEntries(oystehr, orderId);
        const sameLotAsBefore = previousLotKey === administrationLotKey(medicationAdministration);
        const target = await resolveVaccineStockTarget(
          oystehr,
          medicationAdministration,
          sameLotAsBefore ? getHeldLotIds(existing) : []
        );
        const written = await writeAdministrationStockChanges(
          oystehr,
          medicationAdministration,
          target,
          existing,
          performerReference
        );
        return { written, existing };
      },
      {
        onConflict: (attempt) =>
          console.log(
            `MedicationAdministration/${orderId} or its lot changed while writing its stock, re-reading the order and retrying (attempt ${attempt})`
          ),
      }
    );
    const warnings = (
      await Promise.all(written.map((change) => fundingSourceWarnings(oystehr, change, existing))).catch((error) => {
        console.error('Error checking the funding source of a returned vaccine dose:', error);
        captureException(error);
        return [];
      })
    ).flat();
    return warnings.length ? { fundingSourceWarnings: warnings } : {};
  } catch (error) {
    console.error('Error syncing the vaccine stock of an immunization order:', error);
    captureException(error);
    return { stockUpdateFailed: true };
  }
}
