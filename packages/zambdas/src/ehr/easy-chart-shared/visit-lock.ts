// The signed-visit lock, enforced server-side for the Easy Chart endpoints that write. They write under the M2M
// token, so the EHR's read-only rule (appointment-accessibility.helper) would otherwise only hold in the browser.

import Oystehr from '@oystehr/sdk';
import { Appointment, Encounter } from 'fhir/r4b';
import { CANCELLED_VISIT_NO_PROVIDER_MESSAGE, EASY_CHART_VISIT_LOCKED_MESSAGE } from 'utils/lib/easy-chart/access';
import { getAttendingPractitionerId } from 'utils/lib/fhir/practitioners';
import {
  isCancelledOrNoShowVisit,
  isCancelledOrNoShowVisitWithoutAttending,
  isVisitChartLocked,
} from 'utils/lib/fhir/visit-lock';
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

async function isAttendingProviderStale(oystehr: Oystehr, encounter: Encounter): Promise<boolean> {
  const attendingPractitionerId = getAttendingPractitionerId(encounter);
  if (!attendingPractitionerId) return false;
  const roles = await getPractitionerRoles(oystehr, attendingPractitionerId);
  return !!roles && !canBeAssignedAsProvider({ roles });
}

async function assertNotInactiveWithoutProvider(
  oystehr: Oystehr,
  encounter: Encounter,
  appointment: Appointment | undefined,
  zambdaName: string
): Promise<void> {
  if (!isCancelledOrNoShowVisit(encounter, appointment)) return;
  const isStale = await isAttendingProviderStale(oystehr, encounter);
  if (isCancelledOrNoShowVisitWithoutAttending(encounter, appointment, isStale)) {
    console.log(`[${zambdaName}] refused: the visit is cancelled or no-show and has no usable attending provider`);
    throw INVALID_INPUT_ERROR(CANCELLED_VISIT_NO_PROVIDER_MESSAGE);
  }
}

export async function assertVisitAllowsOrders(
  oystehr: Oystehr,
  encounterId: string,
  zambdaName: string
): Promise<void> {
  const { encounter, appointment } = await fetchVisit(oystehr, encounterId);
  await assertNotInactiveWithoutProvider(oystehr, encounter, appointment, zambdaName);
}

export async function assertVisitIsEditable(oystehr: Oystehr, encounterId: string, zambdaName: string): Promise<void> {
  const { encounter, appointment } = await fetchVisit(oystehr, encounterId);
  if (isVisitChartLocked(encounter, appointment)) {
    console.log(`[${zambdaName}] refused: the visit is locked`);
    throw INVALID_INPUT_ERROR(EASY_CHART_VISIT_LOCKED_MESSAGE);
  }
  await assertNotInactiveWithoutProvider(oystehr, encounter, appointment, zambdaName);
}
