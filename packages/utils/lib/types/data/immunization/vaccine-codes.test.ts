import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CVX_VACCINES } from './cvx-vaccines.generated';
import { MVX_MANUFACTURERS } from './mvx-manufacturers.generated';
import { NDC_VACCINE_PRODUCTS } from './ndc-vaccines.generated';
import { parseCdcCvx, parseCdcMvx, parseCdcNdc } from './vaccine-codes';
import { findCvxVaccine } from './vaccine-lookup';

const SOURCE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../../scripts/data/cdc-vaccines');
const readSource = (file: string): Buffer => readFileSync(resolve(SOURCE_DIR, file));

const cvxRow = (cvx: string, name: string, status = 'Active', nonVaccine = 'False', notes = ''): string =>
  `${cvx.padEnd(10)}|${name}|${name}, full name|${notes}|${status}|${nonVaccine}|2024/01/31`;

describe('parseCdcCvx', () => {
  it('keeps active vaccines a practice would stock, in name order', () => {
    const text = [
      `\uFEFF${cvxRow('115', 'Tdap', 'Active', 'False', 'booster')}`,
      cvxRow('03', 'MMR'),
      cvxRow('20', 'DTaP'),
      cvxRow('138', 'Td (adult) not adsorbed', 'Inactive'),
      cvxRow('999', 'unknown vaccine or immune globulin', 'Inactive'),
      cvxRow('86', 'IG', 'Active', 'True'),
      cvxRow('160', 'Influenza A monovalent (H5N1), ADJUVANTED-2013'),
      '',
    ].join('\r\n');

    expect(parseCdcCvx(text)).toEqual([
      { cvx: '20', name: 'DTaP', fullName: 'DTaP, full name' },
      { cvx: '03', name: 'MMR', fullName: 'MMR, full name' },
      { cvx: '115', name: 'Tdap', fullName: 'Tdap, full name', notes: 'booster' },
    ]);
  });

  it('rejects a file that is not the CDC CVX layout', () => {
    expect(() => parseCdcCvx('<html>Service unavailable</html>')).toThrow('1 fields on row 1, expected 7');
    expect(() => parseCdcCvx(cvxRow('1x', 'Bad'))).toThrow('Malformed CVX "1x" on row 1');
    expect(() => parseCdcCvx(cvxRow('03', 'MMR', 'Active', 'maybe'))).toThrow('CVX 03 has an unexpected status');
    expect(() => parseCdcCvx([cvxRow('03', 'MMR'), '', cvxRow('03', 'MMR')].join('\n'))).toThrow(
      'Duplicate CVX 03 on row 3'
    );
    expect(() => parseCdcCvx(cvxRow('138', 'Td', 'Inactive'))).toThrow('No active CVX vaccines found');
  });
});

describe('parseCdcMvx', () => {
  it('keeps active manufacturers, in code order', () => {
    const text = [
      'SKB|GlaxoSmithKline|includes SmithKline Beecham|Active|2010/05/28',
      'AB|Abbott Laboratories||Inactive|2017/11/16',
      'MSD|Merck and Co., Inc.||Active|2010/05/28',
    ].join('\r\n');

    expect(parseCdcMvx(text)).toEqual([
      { mvx: 'MSD', name: 'Merck and Co., Inc.' },
      { mvx: 'SKB', name: 'GlaxoSmithKline' },
    ]);
  });

  it('rejects a file that is not the CDC MVX layout', () => {
    expect(() => parseCdcMvx('SKB|GlaxoSmithKline|Active|2010/05/28')).toThrow('4 fields on row 1, expected 5');
    expect(() => parseCdcMvx('skb|GlaxoSmithKline||Active|2010/05/28')).toThrow('Malformed MVX "skb" on row 1');
    expect(() => parseCdcMvx('SKB|GlaxoSmithKline||Active|28.05.2010')).toThrow('MVX SKB has an unexpected status');
  });
});

const NDC_HEADER = [
  'SequenceNumber',
  'Sale NDC11',
  'Sale Proprietary Name',
  'Sale Labeler',
  'Start Date',
  'End Date',
  'Sale GTIN',
  'Sale Last Update',
  'Use NDC11',
  'No use NDC',
  'Use GTIN',
  'Use Last Update',
  'CVX Code',
  'CVX Description',
  'MVX Code',
];

type NdcRow = Partial<Record<string, string>>;

const ndcFile = (rows: NdcRow[], header = NDC_HEADER, lineEnding = '\r\n'): string =>
  `\uFEFF${[header, ...rows.map((row) => header.map((column) => row[column] ?? ''))]
    .map((cells) => cells.map((cell) => `"${cell}"`).join('|'))
    .join(lineEnding)}${lineEnding}`;

const MMR_ROW: NdcRow = {
  SequenceNumber: '1',
  'Sale NDC11': '00006-4681-00',
  'Sale Proprietary Name': 'M-M-R II',
  'Sale Labeler': 'Merck Sharp & Dohme LLC',
  'Start Date': '01/01/2000',
  'Use NDC11': '00006-4681-01',
  'No use NDC': 'False',
  'CVX Code': '03',
  'CVX Description': 'MMR',
  'MVX Code': 'MSD',
};

const ndcRow = (saleNdc: string, overrides: NdcRow = {}): NdcRow => ({
  ...MMR_ROW,
  'Sale NDC11': saleNdc,
  'Use NDC11': '',
  ...overrides,
});

const OFFERED = new Set(['03', '115', '143']);

describe('parseCdcNdc', () => {
  it('reads the columns by name, keeps NDCs and codes as text with their leading zeroes, and ignores the BOM', () => {
    const mmr = { saleNdc: '00006-4681-00', useNdc: '00006-4681-01', name: 'M-M-R II', cvx: '03', mvx: 'MSD' };

    expect(parseCdcNdc(ndcFile([MMR_ROW]), OFFERED)).toEqual([mmr]);
    expect(parseCdcNdc(ndcFile([MMR_ROW], [...NDC_HEADER].reverse()), OFFERED)).toEqual([mmr]);
    expect(parseCdcNdc(ndcFile([MMR_ROW], NDC_HEADER, '\n'), OFFERED)).toEqual([mmr]);
  });

  it('keeps a package still sold or whose sale ended on or after 2024-01-01, and drops one that ended before', () => {
    const text = ndcFile([
      ndcRow('00006-0001-01'),
      ndcRow('00006-0002-01', { 'End Date': '12/31/2023' }),
      ndcRow('00006-0003-01', { 'End Date': '01/01/2024' }),
      ndcRow('00006-0004-01', { 'End Date': '01/02/2024' }),
      ndcRow('00006-0005-01', { 'End Date': '06/30/2009' }),
    ]);

    expect(parseCdcNdc(text, OFFERED).map((product) => product.saleNdc)).toEqual([
      '00006-0001-01',
      '00006-0003-01',
      '00006-0004-01',
    ]);
  });

  it('reads an end date as a calendar date, leap days included', () => {
    const text = ndcFile([
      ndcRow('00006-0001-01', { 'End Date': '02/29/2024' }),
      ndcRow('00006-0002-01', { 'End Date': '02/29/2000' }),
      ndcRow('00006-0003-01', { 'End Date': '12/31/2023' }),
    ]);

    expect(parseCdcNdc(text, OFFERED).map((product) => product.saleNdc)).toEqual(['00006-0001-01']);
  });

  it.each([
    '99/99/2025',
    '02/30/2025',
    '02/29/2025',
    '02/29/2100',
    '13/01/2024',
    '00/10/2024',
    '01/32/2024',
    '1/02/2024',
  ])('rejects the end date %s, which is not a date', (endDate) => {
    expect(() => parseCdcNdc(ndcFile([ndcRow('00006-4681-00', { 'End Date': endDate })]), OFFERED)).toThrow(
      'NDC 00006-4681-00 has an unexpected end date on row 2'
    );
  });

  it('keeps only the vaccines it is given, whatever their manufacturer, and leaves out an empty use NDC or MVX code', () => {
    const text = ndcFile([
      ndcRow('51285-0138-50', { 'Sale Proprietary Name': 'Adenovirus', 'CVX Code': '143', 'MVX Code': 'BRR' }),
      ndcRow('59267-4426-02', { 'Sale Proprietary Name': 'Comirnaty', 'CVX Code': '308', 'MVX Code': 'PFR' }),
      ndcRow('58160-0842-11', { 'Sale Proprietary Name': 'BOOSTRIX', 'CVX Code': '115', 'MVX Code': '' }),
    ]);

    expect(parseCdcNdc(text, OFFERED)).toEqual([
      { saleNdc: '51285-0138-50', name: 'Adenovirus', cvx: '143', mvx: 'BRR' },
      { saleNdc: '58160-0842-11', name: 'BOOSTRIX', cvx: '115' },
    ]);
  });

  it('keeps one of identical packages and every package that differs, in sale then use NDC order', () => {
    const text = ndcFile([
      ndcRow('58160-0821-11', { 'Use NDC11': '58160-0821-01', 'CVX Code': '43' }),
      ndcRow('00006-4681-00', { 'Use NDC11': '00006-4681-02', SequenceNumber: '7' }),
      ndcRow('58160-0821-11', { 'Use NDC11': '58160-0821-01', 'CVX Code': '03' }),
      ndcRow('00006-4681-00', { 'Use NDC11': '00006-4681-01', SequenceNumber: '8' }),
      ndcRow('00006-4681-00', { 'Use NDC11': '00006-4681-02', SequenceNumber: '9', 'Sale GTIN': '0300064681002' }),
    ]);

    expect(parseCdcNdc(text, new Set(['03', '43'])).map(({ saleNdc, useNdc, cvx }) => [saleNdc, useNdc, cvx])).toEqual([
      ['00006-4681-00', '00006-4681-01', '03'],
      ['00006-4681-00', '00006-4681-02', '03'],
      ['58160-0821-11', '58160-0821-01', '03'],
      ['58160-0821-11', '58160-0821-01', '43'],
    ]);
  });

  it('rejects a file that is not the CDC NDC crosswalk layout', () => {
    expect(() => parseCdcNdc('<html>Service unavailable</html>', OFFERED)).toThrow('Missing "Sale NDC11" column');
    expect(() => parseCdcNdc('', OFFERED)).toThrow('Missing "Sale NDC11" column');
    expect(() => parseCdcNdc(ndcFile([MMR_ROW], NDC_HEADER.slice(0, -1)), OFFERED)).toThrow(
      'Missing "MVX Code" column'
    );
    expect(() => parseCdcNdc(`${ndcFile([MMR_ROW])}"1"|"00006-4681-00"\r\n`, OFFERED)).toThrow(
      '2 fields on row 3, expected 15'
    );
    expect(() => parseCdcNdc(ndcFile([ndcRow('6-4681-00')]), OFFERED)).toThrow(
      'Malformed sale NDC "6-4681-00" on row 2'
    );
    expect(() => parseCdcNdc(ndcFile([ndcRow('00006-4681-00', { 'Use NDC11': '0006468101' })]), OFFERED)).toThrow(
      'Malformed use NDC "0006468101" on row 2'
    );
    expect(() => parseCdcNdc(ndcFile([ndcRow('00006-4681-00', { 'CVX Code': 'x3' })]), OFFERED)).toThrow(
      'NDC 00006-4681-00 has a malformed CVX "x3" on row 2'
    );
    expect(() => parseCdcNdc(ndcFile([ndcRow('00006-4681-00', { 'End Date': '2024-01-01' })]), OFFERED)).toThrow(
      'NDC 00006-4681-00 has an unexpected end date on row 2'
    );
    expect(() => parseCdcNdc(ndcFile([MMR_ROW]), new Set(['115']))).toThrow('No NDC vaccine products found');
  });
});

describe('CDC source files (run `npm run codes:vaccines` if these fail)', () => {
  const manifest: Record<string, { bytes: number; sha256: string }> = JSON.parse(
    readSource('sources.json').toString('utf-8')
  );
  const offered = new Set(CVX_VACCINES.map((vaccine) => vaccine.cvx));
  const ndcText = (): string => readSource('ndc.txt').toString('utf-8');

  it.each(['cvx.txt', 'mvx.txt', 'ndc.txt'])('%s is the download sources.json recorded', (file) => {
    const body = readSource(file);
    expect({ bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }).toEqual({
      bytes: manifest[file].bytes,
      sha256: manifest[file].sha256,
    });
  });

  it('the CVX table matches cvx.txt', () => {
    expect(CVX_VACCINES).toEqual(parseCdcCvx(readSource('cvx.txt').toString('utf-8')));
  });

  it('the MVX table matches mvx.txt', () => {
    expect(MVX_MANUFACTURERS).toEqual(parseCdcMvx(readSource('mvx.txt').toString('utf-8')));
  });

  it('the NDC table matches ndc.txt, kept to the vaccines of the CVX table', () => {
    expect(NDC_VACCINE_PRODUCTS).toEqual(parseCdcNdc(ndcText(), offered));
  });

  it('the NDC table does not depend on the order of the rows in ndc.txt', () => {
    const [header, ...rows] = ndcText().split('\r\n');
    expect(parseCdcNdc([header, ...rows.reverse()].join('\r\n'), offered)).toEqual(NDC_VACCINE_PRODUCTS);
  });

  it('every package in the NDC table is a vaccine of the CVX table, so none is CVX 308', () => {
    expect(NDC_VACCINE_PRODUCTS.filter((product) => !offered.has(product.cvx))).toEqual([]);
    expect(NDC_VACCINE_PRODUCTS.filter((product) => product.cvx === '308')).toEqual([]);
  });

  it('keeps each adult ENGERIX-B package (58160-0821) under both CVX 43 and 44', () => {
    expect(
      NDC_VACCINE_PRODUCTS.filter((product) => product.saleNdc.startsWith('58160-0821-')).map(
        ({ saleNdc, useNdc, cvx }) => [saleNdc, useNdc, cvx]
      )
    ).toEqual([
      ['58160-0821-11', '58160-0821-01', '43'],
      ['58160-0821-11', '58160-0821-01', '44'],
      ['58160-0821-34', '58160-0821-05', '43'],
      ['58160-0821-34', '58160-0821-05', '44'],
      ['58160-0821-52', '58160-0821-43', '43'],
      ['58160-0821-52', '58160-0821-43', '44'],
    ]);
  });

  it('keeps the Adenovirus package under its inactive manufacturer BRR beside the active TVA', () => {
    expect(
      NDC_VACCINE_PRODUCTS.filter((product) => product.saleNdc === '51285-0138-50').map(({ useNdc, cvx, mvx }) => [
        useNdc,
        cvx,
        mvx,
      ])
    ).toEqual([
      ['51285-0174-02', '143', 'BRR'],
      ['51285-0174-02', '143', 'TVA'],
      ['51285-0175-02', '143', 'BRR'],
      ['51285-0175-02', '143', 'TVA'],
    ]);
  });
});

describe('findCvxVaccine', () => {
  it('finds a vaccine in the list by its CVX code', () => {
    expect(findCvxVaccine('115')?.name).toBe('Tdap');
    expect(findCvxVaccine('138')).toBeUndefined();
    expect(findCvxVaccine('3a1c-medication-id')).toBeUndefined();
    expect(findCvxVaccine(undefined)).toBeUndefined();
  });
});
