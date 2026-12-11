import { Appointment, Encounter } from 'fhir/r4b';
import { describe, expect, it } from 'vitest';
import { isCancelledOrNoShowVisit, isCancelledOrNoShowVisitWithoutAttending, isVisitReadOnly } from './visit-lock';

const attender = {
  type: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ParticipationType', code: 'ATND' }] }],
  individual: { reference: 'Practitioner/p1' },
};

const encounter = (overrides: Partial<Encounter> = {}): Encounter => ({
  resourceType: 'Encounter',
  status: 'planned',
  class: { code: 'AMB' },
  ...overrides,
});
const appointment = (status: Appointment['status']): Appointment => ({
  resourceType: 'Appointment',
  status,
  participant: [],
});

describe('isCancelledOrNoShowVisit', () => {
  it('is true for a cancelled or no-show appointment', () => {
    expect(isCancelledOrNoShowVisit(encounter(), appointment('cancelled'))).toBe(true);
    expect(isCancelledOrNoShowVisit(encounter(), appointment('noshow'))).toBe(true);
  });
  it('is true when only the encounter is cancelled', () => {
    expect(isCancelledOrNoShowVisit(encounter({ status: 'cancelled' }), appointment('fulfilled'))).toBe(true);
  });
  it('is false for an active visit, even with a cancelled appointment', () => {
    expect(isCancelledOrNoShowVisit(encounter({ status: 'in-progress' }), appointment('cancelled'))).toBe(false);
    expect(isCancelledOrNoShowVisit(encounter(), appointment('booked'))).toBe(false);
  });
  it('is false without an encounter or appointment', () => {
    expect(isCancelledOrNoShowVisit(undefined, appointment('cancelled'))).toBe(false);
    expect(isCancelledOrNoShowVisit(encounter(), undefined)).toBe(false);
  });
});

describe('isCancelledOrNoShowVisitWithoutAttending', () => {
  it('is true without an attending provider', () => {
    expect(isCancelledOrNoShowVisitWithoutAttending(encounter(), appointment('cancelled'))).toBe(true);
  });
  it('is false with an attending provider', () => {
    const withAttender = encounter({ participant: [attender] });
    expect(isCancelledOrNoShowVisitWithoutAttending(withAttender, appointment('cancelled'))).toBe(false);
  });
  it('is true with a stale attending provider', () => {
    const withAttender = encounter({ participant: [attender] });
    expect(isCancelledOrNoShowVisitWithoutAttending(withAttender, appointment('noshow'), true)).toBe(true);
  });
  it('ignores a stale provider on a visit that is not cancelled or no-show', () => {
    const withAttender = encounter({ participant: [attender] });
    expect(isCancelledOrNoShowVisitWithoutAttending(withAttender, appointment('booked'), true)).toBe(false);
  });
});

describe('isVisitReadOnly', () => {
  it('is read-only for a cancelled visit without a provider and editable with one', () => {
    expect(isVisitReadOnly(encounter(), appointment('cancelled'))).toBe(true);
    expect(isVisitReadOnly(encounter({ participant: [attender] }), appointment('cancelled'))).toBe(false);
  });
  it('is not read-only for an ordinary visit', () => {
    expect(isVisitReadOnly(encounter(), appointment('booked'))).toBe(false);
  });
});
