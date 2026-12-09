// The signed-visit lock, enforced server-side for the Easy Chart endpoints that write. They write under the M2M
// token, so the EHR's read-only rule (appointment-accessibility.helper) would otherwise only hold in the browser.

import Oystehr from '@oystehr/sdk';
import { Appointment, Encounter } from 'fhir/r4b';
import { EASY_CHART_VISIT_LOCKED_MESSAGE } from 'utils/lib/easy-chart/access';
import { getAttendingPractitionerId } from 'utils/lib/fhir/practitioners';
import { isCancelledOrNoShowVisitWithoutAttending, isVisitChartLocked } from 'utils/lib/fhir/visit-lock';
import { canBeAssignedAsProvider } from 'utils/lib/types/api/get-employees/get-employees.types';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { getPractitionerRoles } from '../../shared/auth';

async function fetchVisit(
  oystehr: Oystehr,
  encounterId: string
): Promise<{ encounter: Encounter; appointment: Appointment | undefined }> {
  const resources = (
    await oystehr.fhir.search<Encounter | Appointment>({
      resourceType: 'Encounter',
      params: [
        { name: '_id', value: encounterId },
        { name: '_include', value: 'Encounter:appointment' },
      ],
    })
  ).unbundle();
  const encounter = resources.find((r): r is Encounter => r.resourceType === 'Encounter');
  if (!encounter) throw INVALID_INPUT_ERROR('The visit could not be found');
  const appointment = resources.find((r): r is Appointment => r.resourceType === 'Appointment');
  return { encounter, appointment };
}

/**
 * The same rule as the EHR's `isAppointmentReadOnly`: an annotation follow-up has no Appointment of its own, so its
 * lock is on the Encounter; every other visit is locked through its Appointment.
 */
export async function isVisitLocked(oystehr: Oystehr, encounterId: string): Promise<boolean> {
  const { encounter, appointment } = await fetchVisit(oystehr, encounterId);
  return isVisitChartLocked(encounter, appointment);
}

const CANCELLED_VISIT_NO_PROVIDER_MESSAGE =
  'This visit is cancelled or a no-show and has no attending provider, so it cannot be changed';

/**
 * Whether the visit's attending provider (the Attender) can no longer be assigned as one: deactivated, or no longer
 * holding the Provider role. Same role check as assertAssignedProviderCanSign. A Practitioner with no resolvable user
 * (e.g. an M2M client's profile) is not stale: block on a known-bad role, never on an unresolved identity.
 */
async function isAttendingProviderStale(oystehr: Oystehr, encounter: Encounter): Promise<boolean> {
  const attendingPractitionerId = getAttendingPractitionerId(encounter);
  if (!attendingPractitionerId) return false;
  const roles = await getPractitionerRoles(oystehr, attendingPractitionerId);
  return !!roles && !canBeAssignedAsProvider({ roles });
}

/**
 * Refuses work on a cancelled or no-show visit that has no usable attending provider: none assigned, or the one
 * assigned is stale. This mirrors the EHR's read-only rule. The roles lookup only happens for such inactive visits.
 */
async function assertNotInactiveWithoutProvider(
  oystehr: Oystehr,
  encounter: Encounter,
  appointment: Appointment | undefined,
  zambdaName: string
): Promise<void> {
  // With isProviderStale forced on, the predicate is true exactly for an inactive visit, so it gates the lookup.
  const isInactiveVisit = isCancelledOrNoShowVisitWithoutAttending(encounter, appointment, true);
  if (!isInactiveVisit) return;
  const isStale = await isAttendingProviderStale(oystehr, encounter);
  if (isCancelledOrNoShowVisitWithoutAttending(encounter, appointment, isStale)) {
    console.log(`[${zambdaName}] refused: the visit is cancelled or no-show and has no usable attending provider`);
    throw INVALID_INPUT_ERROR(CANCELLED_VISIT_NO_PROVIDER_MESSAGE);
  }
}

/** Refuses an order on a cancelled or no-show visit without a usable attending provider. Signed visits are not checked. */
export async function assertVisitAllowsOrders(
  oystehr: Oystehr,
  encounterId: string,
  zambdaName: string
): Promise<void> {
  const { encounter, appointment } = await fetchVisit(oystehr, encounterId);
  await assertNotInactiveWithoutProvider(oystehr, encounter, appointment, zambdaName);
}

/**
 * Refuses the request when the visit is read-only in the EHR: signed and locked, or cancelled/no-show without a
 * usable attending provider. The two keep separate errors. Applies to every caller, the service client included.
 */
export async function assertVisitIsEditable(oystehr: Oystehr, encounterId: string, zambdaName: string): Promise<void> {
  const { encounter, appointment } = await fetchVisit(oystehr, encounterId);
  if (isVisitChartLocked(encounter, appointment)) {
    console.log(`[${zambdaName}] refused: the visit is locked`);
    throw INVALID_INPUT_ERROR(EASY_CHART_VISIT_LOCKED_MESSAGE);
  }
  await assertNotInactiveWithoutProvider(oystehr, encounter, appointment, zambdaName);
}
