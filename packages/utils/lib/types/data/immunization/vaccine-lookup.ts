import { CVX_VACCINES } from './cvx-vaccines.generated';
import { MVX_MANUFACTURERS } from './mvx-manufacturers.generated';
import { NDC_VACCINE_PRODUCTS } from './ndc-vaccines.generated';
import type { CvxVaccine, MvxManufacturer, NdcVaccineLookupResult, NdcVaccineProduct } from './vaccine-codes';

export const findCvxVaccine = (cvx: string | undefined): CvxVaccine | undefined =>
  cvx ? CVX_VACCINES.find((vaccine) => vaccine.cvx === cvx) : undefined;

export const getMvxManufacturer = (mvx: string | undefined): MvxManufacturer | undefined =>
  mvx ? MVX_MANUFACTURERS.find((manufacturer) => manufacturer.mvx === mvx) : undefined;

const TEN_DIGIT_NDC_SEGMENTS = ['4-4-2', '5-3-2', '5-4-1'];

const ndc11Candidates = (input: string): string[] => {
  const ndc = input.trim();
  if (/^\d{11}$/.test(ndc)) return [`${ndc.slice(0, 5)}-${ndc.slice(5, 9)}-${ndc.slice(9)}`];
  if (/^\d{10}$/.test(ndc)) {
    return [
      `0${ndc.slice(0, 4)}-${ndc.slice(4, 8)}-${ndc.slice(8)}`,
      `${ndc.slice(0, 5)}-0${ndc.slice(5, 8)}-${ndc.slice(8)}`,
      `${ndc.slice(0, 5)}-${ndc.slice(5, 9)}-0${ndc.slice(9)}`,
    ];
  }
  const segments = ndc.split('-');
  if (segments.length !== 3 || !segments.every((segment) => /^\d+$/.test(segment))) return [];
  const shape = segments.map((segment) => segment.length).join('-');
  if (shape !== '5-4-2' && !TEN_DIGIT_NDC_SEGMENTS.includes(shape)) return [];
  const [labeler, product, pkg] = segments;
  return [`${labeler.padStart(5, '0')}-${product.padStart(4, '0')}-${pkg.padStart(2, '0')}`];
};

interface IdentifiedNdc {
  displayNdc: string;
  saleNdcs: string[];
  name: string;
  cvxCodes: string[];
  mvxs: (string | undefined)[];
}

const distinct = <T extends string | undefined>(values: T[]): T[] => [...new Set(values)].sort();

const sameCodes = (a: readonly (string | undefined)[], b: readonly (string | undefined)[]): boolean =>
  a.length === b.length && a.every((code, index) => code === b[index]);

const identifyNdc11 = (
  ndc: string,
  products: readonly NdcVaccineProduct[]
): IdentifiedNdc | 'ambiguous' | undefined => {
  const records = products.filter((product) => product.saleNdc === ndc || product.useNdc === ndc);
  if (!records.length) return undefined;
  const saleNdcs = distinct(records.map((record) => record.saleNdc));
  const [cvxCodes, ...otherPackagesCvxCodes] = saleNdcs.map((saleNdc) =>
    distinct(records.filter((record) => record.saleNdc === saleNdc).map((record) => record.cvx))
  );
  const names = distinct(records.map((record) => record.name));
  if (names.length > 1 || otherPackagesCvxCodes.some((codes) => !sameCodes(codes, cvxCodes))) return 'ambiguous';
  return {
    displayNdc: saleNdcs.length === 1 ? saleNdcs[0] : ndc,
    saleNdcs,
    name: names[0],
    cvxCodes,
    mvxs: distinct(records.map((record) => record.mvx)),
  };
};

export const identifyNdcVaccine = (
  ndc: string,
  products: readonly NdcVaccineProduct[] = NDC_VACCINE_PRODUCTS
): NdcVaccineLookupResult | undefined => {
  const candidates = ndc11Candidates(ndc).map((candidate) => identifyNdc11(candidate, products));
  if (candidates.includes('ambiguous')) return undefined;
  const [first, ...others] = candidates.filter((candidate): candidate is IdentifiedNdc => candidate !== undefined);
  if (
    !first ||
    others.some(
      (other) =>
        other.name !== first.name || !sameCodes(other.cvxCodes, first.cvxCodes) || !sameCodes(other.mvxs, first.mvxs)
    )
  ) {
    return undefined;
  }
  const [mvx, ...otherMvxs] = first.mvxs;
  return {
    displayNdc: others.every((other) => other.displayNdc === first.displayNdc) ? first.displayNdc : ndc.trim(),
    saleNdcs: distinct([first, ...others].flatMap((candidate) => candidate.saleNdcs)),
    name: first.name,
    cvxCodes: first.cvxCodes,
    ...(mvx && !otherMvxs.length ? { mvx } : {}),
  };
};

export const compareNdcVaccine = (
  vaccine: NdcVaccineLookupResult,
  expectedCvx: string | undefined
): 'match' | 'mismatch' | undefined =>
  expectedCvx ? (vaccine.cvxCodes.includes(expectedCvx) ? 'match' : 'mismatch') : undefined;

export const ndcVaccineName = (vaccine: NdcVaccineLookupResult): string =>
  (vaccine.cvxCodes.length === 1 && findCvxVaccine(vaccine.cvxCodes[0])?.name) || vaccine.name;
