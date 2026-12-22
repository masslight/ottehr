import Oystehr from '@oystehr/sdk';
import { Appointment, Encounter, Location, Practitioner, Slot } from 'fhir/r4b';
import { PRACTITIONER_CODINGS } from 'utils/lib/types/data/appointments/appointments.types';
import { describe, expect, test, vi } from 'vitest';
import { fetchPatientVisits, getProviderFromEncounter } from '../../src/ehr/shared/patient-visits';

const appointment: Appointment = { resourceType: 'Appointment', id: 'a1', status: 'fulfilled', participant: [] };
const encounter: Encounter = {
  resourceType: 'Encounter',
  id: 'e1',
  status: 'finished',
  class: { code: 'ACUTE' },
  appointment: [{ reference: 'Appointment/a1' }],
  participant: [{ type: [{ coding: PRACTITIONER_CODINGS.Attender }], individual: { reference: 'Practitioner/dr1' } }],
};
const practitioner: Practitioner = {
  resourceType: 'Practitioner',
  id: 'dr1',
  name: [{ given: ['Ann'], family: 'Lee' }],
};
const location: Location = { resourceType: 'Location', id: 'l1' };
const slot: Slot = {
  resourceType: 'Slot',
  id: 's1',
  status: 'busy',
  schedule: { reference: 'Schedule/sch1' },
  start: '2026-03-09T15:00:00.000Z',
  end: '2026-03-09T15:15:00.000Z',
};

describe('fetchPatientVisits', () => {
  const search = vi.fn(async () => ({
    total: 1,
    entry: [],
    unbundle: () => [appointment, encounter, practitioner, location, slot],
  }));
  const oystehr = { fhir: { search } } as unknown as Oystehr;

  test('sorts one search of the visit graph into its resource types', async () => {
    const visits = await fetchPatientVisits<Slot>(oystehr, 'p1');
    expect(visits).toEqual({
      appointments: [appointment],
      encounters: [encounter],
      practitioners: [practitioner],
      locations: [location],
      others: [slot],
    });
    expect(search).toHaveBeenCalledTimes(1);
  });

  test("adds the caller's params to the search for the patient's appointments", async () => {
    search.mockClear();
    await fetchPatientVisits(oystehr, 'p1', [{ name: '_sort', value: '-date' }]);
    expect(search.mock.calls[0]).toMatchObject([
      {
        resourceType: 'Appointment',
        params: expect.arrayContaining([
          { name: 'patient._id', value: 'p1' },
          { name: '_revinclude', value: 'Encounter:appointment' },
          { name: '_revinclude:iterate', value: 'Encounter:part-of' },
          { name: '_sort', value: '-date' },
        ]),
      },
    ]);
  });
});

describe('getProviderFromEncounter', () => {
  test("names the encounter's attending practitioner", () => {
    expect(getProviderFromEncounter(encounter, [practitioner])).toEqual({ name: 'Ann Lee', id: 'dr1' });
  });

  test('leaves out a name part the practitioner does not have', () => {
    const lastNameOnly: Practitioner = { ...practitioner, name: [{ family: 'Lee' }] };
    expect(getProviderFromEncounter(encounter, [lastNameOnly])).toEqual({ name: 'Lee', id: 'dr1' });
  });

  test('is undefined when the attending practitioner was not loaded', () => {
    expect(getProviderFromEncounter(encounter, [])).toBeUndefined();
  });
});
