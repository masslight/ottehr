import { DateTime } from 'luxon';

export interface CvxVaccine {
  cvx: string;
  name: string;
  fullName: string;
  notes?: string;
}

export interface MvxManufacturer {
  mvx: string;
  name: string;
}

export interface NdcVaccineProduct {
  saleNdc: string;
  useNdc?: string;
  name: string;
  cvx: string;
  mvx?: string;
}

export interface NdcVaccineLookupResult {
  displayNdc: string;
  saleNdcs: readonly string[];
  name: string;
  cvxCodes: readonly string[];
  mvx?: string;
}

// Active codes a practice would not stock: national stockpile, avian and Southern Hemisphere flu,
// self-administered nasal flu and the shortage-only yellow fever product
export const CVX_NOT_OFFERED: ReadonlySet<string> = new Set([
  '160',
  '183',
  '200',
  '201',
  '202',
  '231',
  '318',
  '321',
  '322',
  '331',
  '333',
  '337',
]);

const CDC_DATE = /^\d{4}\/\d{2}\/\d{2}$/;

function readCdcRows(text: string, fieldCount: number): { row: string; cells: string[] }[] {
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line, index) => ({ line, row: `row ${index + 1}` }))
    .filter(({ line }) => line.trim())
    .map(({ line, row }) => {
      const cells = line.split('|').map((cell) => cell.trim());
      if (cells.length !== fieldCount) throw new Error(`${cells.length} fields on ${row}, expected ${fieldCount}`);
      return { row, cells };
    });
}

export function parseCdcCvx(text: string): CvxVaccine[] {
  const seen = new Set<string>();
  const vaccines: CvxVaccine[] = [];
  readCdcRows(text, 7).forEach(({ row, cells: [cvx, name, fullName, notes, status, nonVaccine, updated] }) => {
    if (!/^\d{2,3}$/.test(cvx)) throw new Error(`Malformed CVX "${cvx}" on ${row}`);
    if (!name || !fullName) throw new Error(`CVX ${cvx} has no name on ${row}`);
    if (!status || !/^(True|False)$/.test(nonVaccine) || !CDC_DATE.test(updated)) {
      throw new Error(`CVX ${cvx} has an unexpected status, non-vaccine flag or date on ${row}`);
    }
    if (seen.has(cvx)) throw new Error(`Duplicate CVX ${cvx} on ${row}`);
    seen.add(cvx);
    if (status === 'Active' && nonVaccine === 'False' && !CVX_NOT_OFFERED.has(cvx)) {
      vaccines.push({ cvx, name, fullName, ...(notes ? { notes } : {}) });
    }
  });
  if (!vaccines.length) throw new Error('No active CVX vaccines found');
  return vaccines.sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

export function parseCdcMvx(text: string): MvxManufacturer[] {
  const seen = new Set<string>();
  const manufacturers: MvxManufacturer[] = [];
  readCdcRows(text, 5).forEach(({ row, cells: [mvx, name, , status, updated] }) => {
    if (!/^[A-Z]{2,3}$/.test(mvx)) throw new Error(`Malformed MVX "${mvx}" on ${row}`);
    if (!name) throw new Error(`MVX ${mvx} has no name on ${row}`);
    if (!status || !CDC_DATE.test(updated)) throw new Error(`MVX ${mvx} has an unexpected status or date on ${row}`);
    if (seen.has(mvx)) throw new Error(`Duplicate MVX ${mvx} on ${row}`);
    seen.add(mvx);
    if (status === 'Active') manufacturers.push({ mvx, name });
  });
  if (!manufacturers.length) throw new Error('No active MVX manufacturers found');
  return manufacturers.sort((a, b) => (a.mvx < b.mvx ? -1 : a.mvx > b.mvx ? 1 : 0));
}

const NDC_11 = /^\d{5}-\d{4}-\d{2}$/;
const OLDEST_KEPT_SALE_END = '2024-01-01';
const NDC_COLUMNS = ['Sale NDC11', 'Sale Proprietary Name', 'End Date', 'Use NDC11', 'CVX Code', 'MVX Code'] as const;

const ndcProductOrder = (product: NdcVaccineProduct): string =>
  [product.saleNdc, product.useNdc ?? '', product.cvx, product.mvx ?? '', product.name].join(' ');

export function parseCdcNdc(text: string, offeredCvx: ReadonlySet<string>): NdcVaccineProduct[] {
  const headerLine = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .find((line) => line.trim());
  const [header, ...rows] = readCdcRows(text, headerLine?.split('|').length ?? 0).map(({ row, cells }) => ({
    row,
    cells: cells.map((cell) => cell.replace(/^"(.*)"$/, '$1').trim()),
  }));
  const columns = NDC_COLUMNS.map((name) => {
    const index = header?.cells.indexOf(name) ?? -1;
    if (index < 0) throw new Error(`Missing "${name}" column`);
    return index;
  });
  const products = new Map<string, NdcVaccineProduct>();
  rows.forEach(({ row, cells }) => {
    const [saleNdc, name, endDate, useNdc, cvx, mvx] = columns.map((index) => cells[index]);
    if (!NDC_11.test(saleNdc)) throw new Error(`Malformed sale NDC "${saleNdc}" on ${row}`);
    if (useNdc && !NDC_11.test(useNdc)) throw new Error(`Malformed use NDC "${useNdc}" on ${row}`);
    if (!name) throw new Error(`NDC ${saleNdc} has no name on ${row}`);
    if (!/^\d{2,3}$/.test(cvx)) throw new Error(`NDC ${saleNdc} has a malformed CVX "${cvx}" on ${row}`);
    if (mvx && !/^[A-Z]{2,3}$/.test(mvx)) throw new Error(`NDC ${saleNdc} has a malformed MVX "${mvx}" on ${row}`);
    const ended = endDate ? DateTime.fromFormat(endDate, 'MM/dd/yyyy', { zone: 'utc' }).toISODate() : null;
    if (endDate && !ended) throw new Error(`NDC ${saleNdc} has an unexpected end date on ${row}`);
    if (!offeredCvx.has(cvx) || (ended && ended < OLDEST_KEPT_SALE_END)) return;
    const product: NdcVaccineProduct = {
      saleNdc,
      ...(useNdc ? { useNdc } : {}),
      name,
      cvx,
      ...(mvx ? { mvx } : {}),
    };
    products.set(ndcProductOrder(product), product);
  });
  if (!products.size) throw new Error('No NDC vaccine products found');
  return [...products.values()].sort((a, b) =>
    ndcProductOrder(a) < ndcProductOrder(b) ? -1 : ndcProductOrder(a) > ndcProductOrder(b) ? 1 : 0
  );
}
