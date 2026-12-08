import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CVX_VACCINES } from './cvx-vaccines.generated';
import { MVX_MANUFACTURERS } from './mvx-manufacturers.generated';
import { NDC_VACCINE_PRODUCTS } from './ndc-vaccines.generated';
import { NDC_KEEP_ENDED_SINCE, ndc11Candidates, parseCdcCvx, parseCdcMvx, parseCdcNdcLookup } from './vaccine-codes';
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

describe('parseCdcNdcLookup', () => {
  const header =
    '"SequenceNumber"|"Sale NDC11"|"Sale Proprietary Name"|"Sale Labeler"|"Start Date"|"End Date"|"Sale GTIN"|"Sale Last Update"|"Use NDC11"|"No use NDC"|"Use GTIN"|"Use Last Update"|"CVX Code"|"CVX Description"|"MVX Code"';
  const row = (sale: string, use: string, cvx: string, end = ''): string =>
    `"1"|"${sale}"|"Brand"|"Labeler"|"01/01/2020"|"${end}"|""|""|"${use}"|"False"|""|""|"${cvx}"|"desc"|"MSD"`;

  it('keeps the offered vaccines, drops long-ended packages and duplicate rows, and ignores the BOM', () => {
    const text = [
      '\uFEFF' + header,
      row('00006-4681-00', '00006-4681-01', '03'),
      row('00006-4681-00', '00006-4681-01', '03'),
      row('00006-4047-20', '00006-4047-01', '116', '12/31/2022'),
      row('00006-9999-00', '00006-9999-01', '999'),
    ].join('\r\n');
    expect(parseCdcNdcLookup(text, new Set(['03', '116']), '2024-01-01')).toEqual([
      { saleNdc: '00006-4681-00', useNdc: '00006-4681-01', name: 'Brand', labeler: 'Labeler', cvx: '03', mvx: 'MSD' },
    ]);
  });

  it('keeps a package whose sale ended on or after the cut-off date, in sale then use NDC order', () => {
    const text = [
      header,
      row('00006-4681-00', '00006-4681-02', '03', '01/01/2024'),
      row('00006-4681-00', '00006-4681-01', '03', '06/30/2025'),
      row('00006-4047-20', '', '116'),
    ].join('\r\n');
    expect(parseCdcNdcLookup(text, new Set(['03', '116']), '2024-01-01').map((p) => [p.saleNdc, p.useNdc])).toEqual([
      ['00006-4047-20', undefined],
      ['00006-4681-00', '00006-4681-01'],
      ['00006-4681-00', '00006-4681-02'],
    ]);
  });

  it('rejects a file that is not the CDC NDC crosswalk layout', () => {
    expect(() => parseCdcNdcLookup('"Sale NDC11"|"CVX Code"\n"x"|"03"', new Set(['03']), '2024-01-01')).toThrow(
      'Missing "Sale Proprietary Name" column'
    );
    expect(() => parseCdcNdcLookup('<html>Service unavailable</html>', new Set(['03']), '2024-01-01')).toThrow(
      'Missing "Sale NDC11" column'
    );
  });
});

describe('ndc11Candidates', () => {
  it('spells every usual NDC form as 5-4-2', () => {
    expect(ndc11Candidates('00006-4681-00')).toEqual(['00006-4681-00']);
    expect(ndc11Candidates('00006468100')).toEqual(['00006-4681-00']);
    expect(ndc11Candidates(' 0006-4681-00 ')).toEqual(['00006-4681-00']);
    expect(ndc11Candidates('58160-823-11')).toEqual(['58160-0823-11']);
    expect(ndc11Candidates('49281-0400-5')).toEqual(['49281-0400-05']);
    expect(ndc11Candidates('5816082311')).toEqual(['05816-0823-11', '58160-0823-11', '58160-8231-01']);
  });

  it('returns nothing for something that is not an NDC', () => {
    expect(ndc11Candidates('not an ndc')).toEqual([]);
    expect(ndc11Candidates('')).toEqual([]);
    expect(ndc11Candidates('1234')).toEqual([]);
    expect(ndc11Candidates('58160-82311')).toEqual([]);
  });
});

describe('CDC source files (run `npm run codes:vaccines` if these fail)', () => {
  const manifest: Record<string, { bytes: number; sha256: string }> = JSON.parse(
    readSource('sources.json').toString('utf-8')
  );

  it.each(['cvx.txt', 'mvx.txt', 'cdc-ndc-lookup.txt'])('%s is the download sources.json recorded', (file) => {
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

  it('the NDC table matches cdc-ndc-lookup.txt, cut down to the vaccines in the CVX table', () => {
    expect(NDC_VACCINE_PRODUCTS).toEqual(
      parseCdcNdcLookup(
        readSource('cdc-ndc-lookup.txt').toString('utf-8'),
        new Set(CVX_VACCINES.map((vaccine) => vaccine.cvx)),
        NDC_KEEP_ENDED_SINCE
      )
    );
    expect(NDC_VACCINE_PRODUCTS.length).toBeGreaterThan(0);
  });

  it('every box in the NDC table is a vaccine in the CVX table', () => {
    const offered = new Set(CVX_VACCINES.map((vaccine) => vaccine.cvx));
    expect(NDC_VACCINE_PRODUCTS.filter((product) => !offered.has(product.cvx))).toEqual([]);
  });

  // Known gap: CDC lists BRR (Barr Laboratories) as Inactive, so these boxes name no manufacturer from the MVX list.
  it('the only boxes whose manufacturer is not in the MVX table are the two BRR ones', () => {
    const listed = new Set(MVX_MANUFACTURERS.map((manufacturer) => manufacturer.mvx));
    expect(
      NDC_VACCINE_PRODUCTS.filter((product) => !listed.has(product.mvx)).map((product) => [
        product.saleNdc,
        product.useNdc,
        product.mvx,
      ])
    ).toEqual([
      ['51285-0138-50', '51285-0174-02', 'BRR'],
      ['51285-0138-50', '51285-0175-02', 'BRR'],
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
