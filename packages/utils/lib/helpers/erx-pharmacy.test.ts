import { describe, expect, it } from 'vitest';
import { ErxDirectoryPharmacy } from '../types/api/erx-search.types';
import { canBePrescribedTo, formatPharmacyAddress } from './erx-pharmacy';

const row = (overrides: Partial<ErxDirectoryPharmacy> = {}): ErxDirectoryPharmacy => ({
  ncpdpId: '4412345',
  npi: '1234567893',
  name: 'CVS/PHARMACY #1234',
  address1: '1200 N MAIN ST',
  city: 'AUSTIN',
  state: 'TX',
  zipCode: '787041234',
  phone: '5125550142',
  specialties: ['Retail'],
  ...overrides,
});

describe('canBePrescribedTo', () => {
  it('is true for a pharmacy with an NPI and a phone', () => {
    expect(canBePrescribedTo(row())).toBe(true);
  });

  it.each([
    ['an NPI', { npi: undefined }],
    ['a phone', { phone: undefined }],
  ])('is false for a pharmacy without %s, which an order needs', (_name, missing) => {
    expect(canBePrescribedTo(row(missing))).toBe(false);
  });
});

describe('formatPharmacyAddress', () => {
  it('puts the address on one line, with a 5-digit zip', () => {
    expect(formatPharmacyAddress(row({ address2: 'STE 100' }))).toBe('1200 N MAIN ST STE 100, AUSTIN, TX 78704');
  });
});
