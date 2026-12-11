import { Appointment, Encounter } from 'fhir/r4b';
import { getAppointmentAccessibilityData } from 'src/features/visits/shared/utils/appointment-accessibility.helper';
import { PRACTITIONER_CODINGS } from 'utils/lib/types/data/appointments/appointments.types';
import { describe, expect, it } from 'vitest';

const attender = PRACTITIONER_CODINGS.Attender[0];
const withAttending: Encounter = {
  resourceType: 'Encounter',
  status: 'planned',
  class: { code: 'AMB' },
  participant: [{ type: [{ coding: [attender] }], individual: { reference: 'Practitioner/p1' } }],
};
const withoutAttending: Encounter = { ...withAttending, participant: [] };
const appt = (status: Appointment['status']): Appointment => ({ resourceType: 'Appointment', status, participant: [] });

describe('isAppointmentReadOnly for cancelled visits', () => {
  it('is read-only when cancelled without an attending provider', () => {
    expect(
      getAppointmentAccessibilityData({ encounter: withoutAttending, appointment: appt('cancelled') })
        .isAppointmentReadOnly
    ).toBe(true);
  });
  it('is editable when cancelled with an attending provider', () => {
    expect(
      getAppointmentAccessibilityData({ encounter: withAttending, appointment: appt('cancelled') })
        .isAppointmentReadOnly
    ).toBe(false);
  });
  it('is read-only when cancelled and the assigned provider is stale', () => {
    expect(
      getAppointmentAccessibilityData({
        encounter: withAttending,
        appointment: appt('cancelled'),
        isAssignedProviderStale: true,
      }).isAppointmentReadOnly
    ).toBe(true);
  });
  it('is read-only when a no-show has no attending provider', () => {
    expect(
      getAppointmentAccessibilityData({ encounter: withoutAttending, appointment: appt('noshow') })
        .isAppointmentReadOnly
    ).toBe(true);
  });
  it('is read-only when only the encounter is cancelled and there is no attending provider', () => {
    expect(
      getAppointmentAccessibilityData({
        encounter: { ...withoutAttending, status: 'cancelled' },
        appointment: appt('fulfilled'),
      }).isAppointmentReadOnly
    ).toBe(true);
  });
  it('does not report a cancelled visit without a provider as signed-locked', () => {
    const result = getAppointmentAccessibilityData({ encounter: withoutAttending, appointment: appt('cancelled') });
    expect(result.isAppointmentReadOnly).toBe(true);
    expect(result.isVisitSignedLocked).toBe(false);
  });
  it('is unaffected for non-cancelled visits without an attending provider', () => {
    expect(
      getAppointmentAccessibilityData({ encounter: withoutAttending, appointment: appt('arrived') })
        .isAppointmentReadOnly
    ).toBe(false);
  });
});
