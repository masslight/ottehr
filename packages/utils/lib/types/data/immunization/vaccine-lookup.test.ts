import { describe, expect, it } from 'vitest';
import { findCvxVaccine, findNdcVaccineProduct, getMvxManufacturer } from './vaccine-lookup';

describe('findCvxVaccine', () => {
  it('finds a vaccine of the list by its CVX code', () => {
    expect(findCvxVaccine('115')).toMatchObject({ cvx: '115', name: 'Tdap' });
  });

  it('finds nothing for a code the list does not have, or for no code', () => {
    expect(findCvxVaccine('a3f1c2d4-0000-4000-8000-000000000001')).toBeUndefined();
    expect(findCvxVaccine('')).toBeUndefined();
    expect(findCvxVaccine(undefined)).toBeUndefined();
  });
});

describe('getMvxManufacturer', () => {
  it('finds a manufacturer of the list by its MVX code', () => {
    expect(getMvxManufacturer('MSD')).toEqual({ mvx: 'MSD', name: 'Merck and Co., Inc.' });
  });

  it('finds nothing for a code the list does not have, or for no code', () => {
    expect(getMvxManufacturer('1111fff')).toBeUndefined();
    // codes are matched as the list writes them
    expect(getMvxManufacturer('msd')).toBeUndefined();
    expect(getMvxManufacturer('')).toBeUndefined();
    expect(getMvxManufacturer(undefined)).toBeUndefined();
  });
});

describe('findNdcVaccineProduct', () => {
  it('finds a box by its sale NDC or its unit-of-use NDC, however the NDC is written', () => {
    // M-M-R II
    const box = { saleNdc: '00006-4681-00', useNdc: '00006-4681-01', cvx: '03', mvx: 'MSD' };
    expect(findNdcVaccineProduct('00006-4681-00')).toMatchObject(box);
    expect(findNdcVaccineProduct('00006468100')).toMatchObject(box);
    expect(findNdcVaccineProduct('0006-4681-00')).toMatchObject(box);
    expect(findNdcVaccineProduct('0006-4681-01')).toMatchObject(box);
    expect(findNdcVaccineProduct('0006468101')).toMatchObject(box);
  });

  it('finds nothing for an NDC the crosswalk does not have, or for something that is not an NDC', () => {
    expect(findNdcVaccineProduct('99999-9999-99')).toBeUndefined();
    expect(findNdcVaccineProduct('M-M-R II')).toBeUndefined();
    expect(findNdcVaccineProduct('')).toBeUndefined();
  });

  // Known gap: CVX 308 is Inactive in the CVX list, so its boxes are not in the table although two were sold into 2024-25.
  it('does not find a box of a vaccine that is not in the vaccine list', () => {
    expect(findNdcVaccineProduct('59267-4426-02')).toBeUndefined();
  });
});
