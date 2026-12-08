import Oystehr from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { MedicationAdministration } from 'fhir/r4b';
import { reconcileAdministrationStock } from '../../shared/medication-inventory';

// What a vaccine dose does to inventory. Kept apart from the order zambdas' own work so the administer-order
// handler stays small.

/**
 * After an administration is saved or cancelled: takes the dose off its inventory lot (or puts it back). The lot
 * is found from the order's catalog vaccine, the visit's location and the lot number on the order, never from what
 * the screen sent. Stock is bookkeeping, so a failure here is reported and never fails the save.
 */
export async function syncVaccineStock(
  oystehr: Oystehr,
  medicationAdministration: MedicationAdministration,
  performerReference: string
): Promise<void> {
  try {
    await reconcileAdministrationStock(oystehr, medicationAdministration, performerReference, undefined, {
      lotByNumber: true,
    });
  } catch (error) {
    console.error('Error syncing vaccine stock for the administration:', error);
    captureException(error);
  }
}
