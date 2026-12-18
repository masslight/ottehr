import { RelatedPerson } from 'fhir/r4b';
import { describe, expect, it } from 'vitest';
import {
  formatPatientEmergencyContact,
  formatRecordedEmergencyContact,
  fundingSourceWarningMessage,
  stockUpdateFailedMessage,
} from './common';

const patientContact = (overrides: Partial<RelatedPerson> = {}): RelatedPerson => ({
  resourceType: 'RelatedPerson',
  patient: { reference: 'Patient/patient-1' },
  relationship: [
    { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0131', code: 'EP', display: 'Parent' }] },
  ],
  name: [{ given: ['Martin', 'James'], family: 'Black' }],
  telecom: [{ system: 'phone', value: '+11234567890' }],
  ...overrides,
});

describe('formatPatientEmergencyContact', () => {
  it('shows relationship, full name and phone from the emergency contact', () => {
    expect(formatPatientEmergencyContact(patientContact())).toBe('Parent | Martin James Black | (123) 456-7890');
  });

  it('skips the parts the contact does not have', () => {
    expect(formatPatientEmergencyContact(patientContact({ relationship: undefined, telecom: undefined }))).toBe(
      'Martin James Black'
    );
  });

  it('ignores a phone number that is no longer in use', () => {
    expect(
      formatPatientEmergencyContact(
        patientContact({ telecom: [{ system: 'phone', value: '1234567890', period: { end: '2026-01-01' } }] })
      )
    ).toBe('Parent | Martin James Black');
  });

  it('returns nothing when the patient has no emergency contact', () => {
    expect(formatPatientEmergencyContact(undefined)).toBeUndefined();
    expect(formatPatientEmergencyContact(patientContact({ relationship: [], name: [], telecom: [] }))).toBeUndefined();
  });
});

describe('formatRecordedEmergencyContact', () => {
  it('shows the contact recorded on an administered order with the relationship label', () => {
    expect(
      formatRecordedEmergencyContact({ relationship: 'legal-guardian', fullName: 'John Doe', mobile: '2027139680' })
    ).toBe('Legal Guardian | John Doe | (202) 713-9680');
  });

  it('returns nothing when no contact was recorded', () => {
    expect(formatRecordedEmergencyContact(undefined)).toBeUndefined();
    expect(formatRecordedEmergencyContact({ relationship: '', fullName: '', mobile: '' })).toBeUndefined();
  });
});

describe('stockUpdateFailedMessage', () => {
  it('tells that the order went through without its stock update, and where to correct the stock', () => {
    expect(stockUpdateFailedMessage('deleted')).toBe(
      'The order was deleted, but the vaccine stock could not be updated. Check the lot in Inventory and adjust it if needed.'
    );
  });
});

describe('fundingSourceWarningMessage', () => {
  it('tells that a dose taken from a lot under one funding source went back to it under another', () => {
    expect(
      fundingSourceWarningMessage({ type: 'relabelled-lot', lotNumber: 'L1', takenAs: 'vfc', returnedAs: 'private' })
    ).toBe(
      'Lot L1 was VFC stock when this dose was taken, but it is now recorded as Private. The dose was returned as Private stock.'
    );
  });

  it('tells that the lot the dose went back to sits beside stock of the same number under another funding source', () => {
    expect(
      fundingSourceWarningMessage({
        type: 'mixed-stock',
        lotNumber: 'L1',
        returnedTo: 'state',
        heldAs: 'vfc',
        heldOnHand: 5,
      })
    ).toBe('The dose was returned to State program lot L1, while VFC lot L1 at this location has 5 on hand.');
  });
});
