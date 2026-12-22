import { describe, expect, it } from 'vitest';
import type { NdcVaccineProduct } from './vaccine-codes';
import {
  compareNdcVaccine,
  findCvxVaccine,
  getMvxManufacturer,
  identifyNdcVaccine,
  ndcVaccineName,
} from './vaccine-lookup';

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

const BOOSTRIX = {
  displayNdc: '58160-0842-11',
  saleNdcs: ['58160-0842-11'],
  name: 'BOOSTRIX',
  cvxCodes: ['115'],
  mvx: 'SKB',
};
const MMR = {
  displayNdc: '00006-4681-00',
  saleNdcs: ['00006-4681-00'],
  name: 'M-M-R II',
  cvxCodes: ['03'],
  mvx: 'MSD',
};
const ADENOVIRUS = {
  displayNdc: '51285-0138-50',
  saleNdcs: ['51285-0138-50'],
  name: 'Adenovirus Type 4 and Type 7 Vaccine, Live',
  cvxCodes: ['143'],
};

describe('identifyNdcVaccine in the CDC NDC crosswalk', () => {
  it.each(['58160-0842-11', '58160084211', '58160-842-11', '5816084211', ' 58160-842-11 '])(
    'identifies a package by its sale NDC written %j',
    (ndc) => {
      expect(identifyNdcVaccine(ndc)).toEqual(BOOSTRIX);
    }
  );

  it.each([
    ['4-4-2', '0006-4681-00', { displayNdc: '00006-4681-00', name: 'M-M-R II' }],
    ['5-3-2', '58160-842-11', { displayNdc: '58160-0842-11', name: 'BOOSTRIX' }],
    ['5-4-1', '50090-1502-0', { displayNdc: '50090-1502-00', name: 'HAVRIX', cvxCodes: ['52'] }],
  ])('pads the short segment of a hyphenated %s NDC, keeping leading zeroes', (_shape, ndc, identified) => {
    expect(identifyNdcVaccine(ndc)).toMatchObject(identified);
  });

  it.each(['00006-4681-01', '00006468101', '0006-4681-01', '0006468101'])(
    'identifies a package by its use NDC written %j, and shows the sale NDC of its only package',
    (ndc) => {
      expect(identifyNdcVaccine(ndc)).toEqual(MMR);
    }
  );

  it.each([
    ['an unknown NDC', '99999-9999-99'],
    ['an empty NDC', ''],
    ['blanks', '   '],
    ['an incomplete NDC', '58160-842'],
    ['too few digits', '581608421'],
    ['too many digits', '581600842111'],
    ['a letter', 'M58160-0842-11'],
    ['a letter in a segment', '58160-0842-1A'],
    ['spaces between segments', '58160 0842 11'],
    ['a 5-5-1 split', '58160-08421-1'],
    ['a 3-5-3 split', '581-60842-11'],
    ['an empty segment', '58160--842-11'],
    ['four segments', '58160-0842-1-1'],
    ['a vaccine name', 'BOOSTRIX'],
  ])('identifies nothing for %s', (_case, ndc) => {
    expect(identifyNdcVaccine(ndc)).toBeUndefined();
  });

  it.each([
    ['58160-0821-11', '58160-0821-01'],
    ['58160-0821-34', '58160-0821-05'],
    ['58160-0821-52', '58160-0821-43'],
  ])(
    'identifies ENGERIX-B %s, and by its use NDC %s, as one product under both CVX 43 and 44 from GlaxoSmithKline',
    (saleNdc, useNdc) => {
      const engerixB = {
        displayNdc: saleNdc,
        saleNdcs: [saleNdc],
        name: 'ENGERIX-B',
        cvxCodes: ['43', '44'],
        mvx: 'SKB',
      };

      expect(identifyNdcVaccine(saleNdc)).toEqual(engerixB);
      expect(identifyNdcVaccine(useNdc)).toEqual(engerixB);
      expect(identifyNdcVaccine(saleNdc.replace(/-/g, ''))).toEqual(engerixB);
    }
  );

  it.each(['51285-0138-50', '51285-0174-02', '51285-0175-02'])(
    'identifies the Adenovirus package %s without a manufacturer, as CDC lists it under both BRR and TVA',
    (ndc) => {
      expect(identifyNdcVaccine(ndc)).toEqual(ADENOVIRUS);
    }
  );

  it('does not identify the packages of CVX 308, which is not in the vaccine list', () => {
    expect(identifyNdcVaccine('59267-4315-02')).toBeUndefined();
    expect(identifyNdcVaccine('59267-4426-02')).toBeUndefined();
  });

  it('identifies nothing for ten bare digits that could be JYNNEOS or RabAvert, and each when hyphenated', () => {
    expect(identifyNdcVaccine('5063200101')).toBeUndefined();
    expect(identifyNdcVaccine('50632-001-01')).toMatchObject({ name: 'JYNNEOS', cvxCodes: ['206'] });
    expect(identifyNdcVaccine('50632-0010-1')).toMatchObject({ name: 'RabAvert', cvxCodes: ['176'] });
  });

  it('shows the use NDC itself, not one of its packages, for a use NDC in several packages', () => {
    expect(identifyNdcVaccine('00005-0100-01')).toEqual({
      displayNdc: '00005-0100-01',
      saleNdcs: ['00005-0100-02', '00005-0100-05', '00005-0100-10'],
      name: 'Trumenba',
      cvxCodes: ['162'],
      mvx: 'PFR',
    });
    expect(identifyNdcVaccine('50632-0001-01')).toMatchObject({
      displayNdc: '50632-0001-01',
      saleNdcs: ['50632-0001-02', '50632-0001-03'],
    });
  });

  it('shows the sale NDC typed for an NDC that is also the use NDC of another package of the same product', () => {
    expect(identifyNdcVaccine('58160-0816-05')).toEqual({
      displayNdc: '58160-0816-05',
      saleNdcs: ['58160-0816-05', '58160-0818-11'],
      name: 'Hiberix',
      cvxCodes: ['48'],
      mvx: 'SKB',
    });
  });
});

describe('identifyNdcVaccine deciding between records', () => {
  const record = (saleNdc: string, overrides: Partial<NdcVaccineProduct> = {}): NdcVaccineProduct => ({
    saleNdc,
    name: 'Vaccine',
    cvx: '03',
    mvx: 'MSD',
    ...overrides,
  });
  const identifyEitherWay = (ndc: string, records: NdcVaccineProduct[]): ReturnType<typeof identifyNdcVaccine> => {
    const identified = identifyNdcVaccine(ndc, records);
    expect(identifyNdcVaccine(ndc, [...records].reverse())).toEqual(identified);
    return identified;
  };

  it('takes the only one of the three spellings of ten bare digits that is a package', () => {
    expect(identifyEitherWay('1234567890', [record('12345-0678-90', { useNdc: '12345-0678-91' })])).toEqual({
      displayNdc: '12345-0678-90',
      saleNdcs: ['12345-0678-90'],
      name: 'Vaccine',
      cvxCodes: ['03'],
      mvx: 'MSD',
    });
  });

  it('identifies spellings that are all the same product, showing the NDC as typed since it is not one package', () => {
    const records = [record('01234-5678-90'), record('12345-0678-90'), record('12345-6789-00')];

    expect(identifyEitherWay('1234567890', records)).toEqual({
      displayNdc: '1234567890',
      saleNdcs: ['01234-5678-90', '12345-0678-90', '12345-6789-00'],
      name: 'Vaccine',
      cvxCodes: ['03'],
      mvx: 'MSD',
    });
  });

  it('shows the package when every spelling is that one package, by its sale or its use NDC', () => {
    const records = [record('01234-5678-90', { useNdc: '12345-0678-90' })];

    expect(identifyEitherWay('1234567890', records)).toMatchObject({
      displayNdc: '01234-5678-90',
      saleNdcs: ['01234-5678-90'],
    });
  });

  it.each([
    ['vaccines', { cvx: '115' }],
    ['names', { name: 'Other vaccine' }],
    ['manufacturers', { mvx: 'PMC' }],
    ['manufacturers, one of them not named', { mvx: undefined }],
  ])('identifies nothing when the spellings are packages of different %s, but each when hyphenated', (_, other) => {
    const records = [record('01234-5678-90'), record('12345-0678-90', other)];

    expect(identifyEitherWay('1234567890', records)).toBeUndefined();
    expect(identifyEitherWay('01234-5678-90', records)).toMatchObject({ displayNdc: '01234-5678-90' });
    expect(identifyEitherWay('12345-678-90', records)).toMatchObject({ displayNdc: '12345-0678-90' });
  });

  it('does not join the vaccines of two spellings, even when one of them has the vaccine of the other', () => {
    const records = [
      record('01234-5678-90', { cvx: '43' }),
      record('01234-5678-90', { cvx: '44' }),
      record('12345-0678-90', { cvx: '44' }),
    ];

    expect(identifyEitherWay('1234567890', records)).toBeUndefined();
  });

  it('identifies nothing when one spelling is a package CDC describes two ways, whatever the others are', () => {
    const records = [
      record('01234-5678-90'),
      record('12345-0678-90'),
      record('12345-7000-01', { useNdc: '12345-6789-00' }),
      record('12345-7000-02', { useNdc: '12345-6789-00', name: 'Other vaccine' }),
    ];

    expect(identifyEitherWay('1234567890', records)).toBeUndefined();
    expect(identifyEitherWay('12345-6789-00', records)).toBeUndefined();
    expect(identifyEitherWay('01234-5678-90', records)).toMatchObject({ displayNdc: '01234-5678-90' });
  });

  it('identifies one package under several vaccines with all of them', () => {
    const records = [record('12345-0678-90', { cvx: '44' }), record('12345-0678-90', { cvx: '43' })];

    expect(identifyEitherWay('12345-0678-90', records)).toMatchObject({ cvxCodes: ['43', '44'], mvx: 'MSD' });
  });

  it('identifies a package under two manufacturers without either of them', () => {
    const records = [record('12345-0678-90', { mvx: 'TVA' }), record('12345-0678-90', { mvx: 'BRR' })];

    expect(identifyEitherWay('12345-0678-90', records)).toEqual({
      displayNdc: '12345-0678-90',
      saleNdcs: ['12345-0678-90'],
      name: 'Vaccine',
      cvxCodes: ['03'],
    });
  });

  it('identifies a use NDC in packages of the same product, keeping a manufacturer only when they all name it', () => {
    const records = [
      record('12345-0678-90', { useNdc: '12345-0678-01' }),
      record('12345-0678-95', { useNdc: '12345-0678-01' }),
      record('12345-0679-90', { useNdc: '12345-0679-01' }),
      record('12345-0679-95', { useNdc: '12345-0679-01', mvx: 'PMC' }),
    ];

    expect(identifyEitherWay('12345-0678-01', records)).toEqual({
      displayNdc: '12345-0678-01',
      saleNdcs: ['12345-0678-90', '12345-0678-95'],
      name: 'Vaccine',
      cvxCodes: ['03'],
      mvx: 'MSD',
    });
    expect(identifyEitherWay('12345-0679-01', records)).not.toHaveProperty('mvx');
  });

  it.each([
    ['names', { name: 'Other vaccine' }],
    ['vaccines', { cvx: '115' }],
  ])('identifies nothing for a use NDC in packages of different %s', (_, other) => {
    const records = [
      record('12345-0678-90', { useNdc: '12345-0678-01', cvx: '43' }),
      record('12345-0678-90', { useNdc: '12345-0678-01', cvx: '44' }),
      record('12345-0678-95', { useNdc: '12345-0678-01', cvx: '43', ...other }),
      record('12345-0678-95', { useNdc: '12345-0678-01', cvx: '44', ...other }),
    ];

    expect(identifyEitherWay('12345-0678-01', records)).toBeUndefined();
    expect(identifyEitherWay('12345-0678-90', records)).toMatchObject({ cvxCodes: ['43', '44'] });
  });

  it('identifies nothing for a sale NDC that is also the use NDC of a different product', () => {
    const records = [record('12345-0678-90'), record('12345-0679-90', { useNdc: '12345-0678-90', cvx: '115' })];

    expect(identifyEitherWay('12345-0678-90', records)).toBeUndefined();
  });

  it('keeps an inactive manufacturer that is the only one named, which is not one that can be picked', () => {
    expect(identifyEitherWay('12345-0678-90', [record('12345-0678-90', { mvx: 'BRR' })])?.mvx).toBe('BRR');
    expect(getMvxManufacturer('BRR')).toBeUndefined();
  });

  it('identifies a package without a manufacturer', () => {
    expect(identifyEitherWay('12345-0678-90', [record('12345-0678-90', { mvx: undefined })])).not.toHaveProperty('mvx');
  });
});

describe('compareNdcVaccine', () => {
  const ENGERIX_B = identifyNdcVaccine('58160-0821-11')!;

  it('matches the expected vaccine when it is one of the vaccines of the package, and mismatches any other', () => {
    expect(compareNdcVaccine(MMR, '03')).toBe('match');
    expect(compareNdcVaccine(MMR, '115')).toBe('mismatch');
    expect(compareNdcVaccine(ENGERIX_B, '43')).toBe('match');
    expect(compareNdcVaccine(ENGERIX_B, '44')).toBe('match');
    expect(compareNdcVaccine(ENGERIX_B, '115')).toBe('mismatch');
    expect(compareNdcVaccine(ENGERIX_B, '03')).toBe('mismatch');
  });

  it('neither matches nor mismatches without an expected vaccine', () => {
    expect(compareNdcVaccine(MMR, undefined)).toBeUndefined();
    expect(compareNdcVaccine(ENGERIX_B, undefined)).toBeUndefined();
    expect(compareNdcVaccine(MMR, '')).toBeUndefined();
  });
});

describe('ndcVaccineName', () => {
  it('names a package of one vaccine by that vaccine, and a package of several by its product name', () => {
    expect(ndcVaccineName(MMR)).toBe('MMR');
    expect(ndcVaccineName(ADENOVIRUS)).toBe('Adenovirus types 4 and 7');
    expect(ndcVaccineName(identifyNdcVaccine('58160-0821-11')!)).toBe('ENGERIX-B');
    expect(ndcVaccineName({ ...MMR, cvxCodes: ['999'] })).toBe('M-M-R II');
  });
});
