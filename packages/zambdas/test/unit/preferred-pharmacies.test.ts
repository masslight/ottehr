import { Patient } from 'fhir/r4b';
import { FHIR_IDENTIFIER_NCPDP } from 'utils/lib/fhir/constants';
import { describe, expect, it } from 'vitest';
import { makePreferredPharmacies } from '../../src/shared/chart-data/preferred-pharmacies';

const patient = (identifier?: { system: string; value: string }[]): Patient => ({
  resourceType: 'Patient',
  contained: [
    {
      resourceType: 'Organization',
      id: 'pharmacy',
      name: 'CVS Pharmacy',
      address: [{ text: '1200 S Congress Ave, Austin, TX 78704' }],
      telecom: [{ system: 'phone', value: '(512) 555-0142' }],
      ...(identifier ? { identifier } : {}),
    },
  ],
});

describe('makePreferredPharmacies', () => {
  it('includes the NCPDP ID of a pharmacy saved from the Surescripts directory', () => {
    expect(makePreferredPharmacies(patient([{ system: FHIR_IDENTIFIER_NCPDP, value: '4400001' }]), undefined)).toEqual([
      {
        name: 'CVS Pharmacy',
        address: '1200 S Congress Ave, Austin, TX 78704',
        phone: '(512) 555-0142',
        ncpdpId: '4400001',
      },
    ]);
  });

  it('leaves out the NCPDP ID of a pharmacy without one', () => {
    expect(makePreferredPharmacies(patient(), undefined)[0]).not.toHaveProperty('ncpdpId');
  });
});
