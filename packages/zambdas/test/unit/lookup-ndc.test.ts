import Oystehr from '@oystehr/sdk';
import { Medication } from 'fhir/r4b';
import { CODE_SYSTEM_NDC } from 'utils/lib/helpers/rcm/constants';
import {
  CVX_CODE_SYSTEM_URL,
  INVENTORY_MEDICATION_TYPE_CODE,
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_DISPENSABLE_DRUG_ID,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  compareNdcProduct,
  fetchNdcProduct,
  ndcPackageCandidates,
  NdcProduct,
  OpenFdaNdcResult,
} from '../../src/ehr/configuration/in-house-medications/lookup-ndc/helpers';
import { lookupVaccineNdc, performEffect } from '../../src/ehr/configuration/in-house-medications/lookup-ndc/index';

vi.mock('@sentry/node-core/light', () => ({ captureException: vi.fn() }));

const catalog: Medication = {
  resourceType: 'Medication',
  id: 'med-catalog',
  identifier: [
    { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_MEDICATION_TYPE_CODE },
    { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: 'Ondansetron HCl Injection Solution 4 MG/2ML' },
  ],
  status: 'active',
  code: {
    coding: [
      { system: CODE_SYSTEM_NDC, code: '0409-1234-01' },
      { system: MEDICATION_DISPENSABLE_DRUG_ID, code: '12345' },
    ],
  },
};

const ondansetronResult: OpenFdaNdcResult = {
  product_ndc: '72572-160',
  generic_name: 'Ondansetron',
  brand_name: 'Ondansetron',
  labeler_name: 'Civica, Inc.',
  dosage_form: 'INJECTION, SOLUTION',
  active_ingredients: [{ name: 'ONDANSETRON HYDROCHLORIDE', strength: '4 mg/2mL' }],
  packaging: [{ package_ndc: '72572-160-25', description: '25 VIAL in 1 CARTON / 2 mL in 1 VIAL' }],
  openfda: { rxcui: ['312086'] },
};

const morphineResult: OpenFdaNdcResult = {
  product_ndc: '0409-1966',
  generic_name: 'Morphine sulfate',
  brand_name: 'Morphine sulfate',
  labeler_name: 'Hospira, Inc.',
  dosage_form: 'INJECTION, SOLUTION',
  active_ingredients: [{ name: 'MORPHINE SULFATE', strength: '4 mg/mL' }],
  packaging: [{ package_ndc: '0409-1966-25', description: '25 CARPUJECT in 1 CARTON' }],
  openfda: { rxcui: ['892602'] },
};

const fdaResponse = (results: OpenFdaNdcResult[]): Response =>
  ({ ok: true, status: 200, json: async () => ({ results }) }) as Response;
const fdaNotFound = (): Response =>
  ({ ok: false, status: 404, json: async () => ({ error: { code: 'NOT_FOUND' } }) }) as Response;

describe('ndcPackageCandidates', () => {
  it('keeps a hyphenated 10-digit package NDC as typed', () => {
    expect(ndcPackageCandidates(' 72572-160-25 ')).toEqual(['72572-160-25']);
    expect(ndcPackageCandidates('0409-1966-25')).toEqual(['0409-1966-25']);
    expect(ndcPackageCandidates('12345-1234-1')).toEqual(['12345-1234-1']);
  });

  it('tries every split of unhyphenated 10 digits', () => {
    expect(ndcPackageCandidates('7257216025')).toEqual(['7257-2160-25', '72572-160-25', '72572-1602-5']);
  });

  it('drops the padding zero every way it could sit in an 11-digit billing NDC', () => {
    expect(ndcPackageCandidates('72572016025')).toEqual(['72572-160-25']);
    expect(ndcPackageCandidates('72572-0160-25')).toEqual(['72572-160-25']);
    expect(ndcPackageCandidates('00409-1966-25')).toEqual(['0409-1966-25']);
    expect(ndcPackageCandidates('00000-0000-01')).toEqual(['0000-0000-01', '00000-000-01', '00000-0000-1']);
  });

  it('returns nothing for something that is not a package NDC', () => {
    expect(ndcPackageCandidates('')).toEqual([]);
    expect(ndcPackageCandidates('123')).toEqual([]);
    expect(ndcPackageCandidates('72572-160')).toEqual([]);
    expect(ndcPackageCandidates('1-2-3-4')).toEqual([]);
  });
});

describe('fetchNdcProduct', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('searches openFDA by every candidate and shapes the product', async () => {
    fetchMock.mockResolvedValue(fdaResponse([ondansetronResult]));
    const product = await fetchNdcProduct(['7257-2160-25', '72572-160-25', '72572-1602-5']);

    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe('https://api.fda.gov/drug/ndc.json');
    expect(url.searchParams.get('search')).toBe(
      'packaging.package_ndc:("7257-2160-25" OR "72572-160-25" OR "72572-1602-5")'
    );
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(product).toEqual({
      packageNdc: '72572-160-25',
      name: 'Ondansetron 4 mg/2mL injection, solution',
      genericName: 'Ondansetron',
      brandName: 'Ondansetron',
      manufacturer: 'Civica, Inc.',
      packageDescription: '25 VIAL in 1 CARTON / 2 mL in 1 VIAL',
      rxcuis: ['312086'],
    });
  });

  it('shows the brand name with the generic when they differ', async () => {
    fetchMock.mockResolvedValue(fdaResponse([{ ...ondansetronResult, brand_name: 'Zofran' }]));
    expect((await fetchNdcProduct(['72572-160-25']))?.name).toBe('Zofran (Ondansetron) 4 mg/2mL injection, solution');
  });

  it('returns undefined when the directory has no such package, and skips the call for no candidates', async () => {
    fetchMock.mockResolvedValue(fdaNotFound());
    expect(await fetchNdcProduct(['72572-160-99'])).toBeUndefined();
    expect(await fetchNdcProduct([])).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('throws on other failures so the caller can report the lookup as unavailable', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503 } as Response);
    await expect(fetchNdcProduct(['72572-160-25'])).rejects.toThrow('503');
    fetchMock.mockRejectedValue(Object.assign(new Error('The operation was aborted'), { name: 'TimeoutError' }));
    await expect(fetchNdcProduct(['72572-160-25'])).rejects.toThrow('aborted');
  });
});

describe('compareNdcProduct', () => {
  const product = (result: OpenFdaNdcResult): NdcProduct => ({
    packageNdc: result.packaging?.[0]?.package_ndc ?? '',
    name: result.generic_name ?? '',
    genericName: result.generic_name,
    brandName: result.brand_name,
    manufacturer: result.labeler_name,
    packageDescription: result.packaging?.[0]?.description,
    rxcuis: result.openfda?.rxcui ?? [],
  });

  it('compares by name when the catalog drug has no RxCUI', () => {
    expect(compareNdcProduct(product(ondansetronResult), catalog)).toEqual({ status: 'match', comparedBy: 'name' });
    expect(compareNdcProduct(product(morphineResult), catalog)).toEqual({ status: 'mismatch', comparedBy: 'name' });
  });

  it('matches a box whose product NDC equals the catalog drug NDC even when the names differ', () => {
    const zofran = product({
      ...morphineResult,
      product_ndc: '0409-1234',
      packaging: [{ package_ndc: '0409-1234-25' }],
    });
    expect(compareNdcProduct(zofran, catalog).status).toBe('match');
  });

  it('needs every ingredient of a combination to be in the catalog name', () => {
    const combo = product({ ...ondansetronResult, generic_name: 'Amoxicillin and Clavulanate Potassium' });
    expect(compareNdcProduct(combo, catalog).status).toBe('mismatch');
    const amoxClav: Medication = {
      ...catalog,
      identifier: [{ system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: 'Amoxicillin-Clavulanate 875-125 mg tablet' }],
    };
    expect(compareNdcProduct(combo, amoxClav).status).toBe('match');
  });

  it('compares by RxCUI when the catalog drug carries one', () => {
    const withRxcui: Medication = {
      ...catalog,
      code: { coding: [{ system: 'http://www.nlm.nih.gov/research/umls/rxnorm', code: '312086' }] },
    };
    expect(compareNdcProduct(product(ondansetronResult), withRxcui)).toEqual({ status: 'match', comparedBy: 'rxcui' });
    expect(compareNdcProduct(product({ ...ondansetronResult, openfda: { rxcui: ['999'] } }), withRxcui)).toEqual({
      status: 'mismatch',
      comparedBy: 'rxcui',
    });
  });
});

describe('lookup-ndc - performEffect', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const oystehr = { fhir: { get: vi.fn().mockResolvedValue(catalog) } } as unknown as Oystehr;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('returns match with the product', async () => {
    fetchMock.mockResolvedValue(fdaResponse([ondansetronResult]));
    const result = await performEffect(oystehr, { ndc: '72572-0160-25', medicationId: 'med-catalog' });
    expect(result.status).toBe('match');
    expect(result.comparedBy).toBe('name');
    expect(result.product?.manufacturer).toBe('Civica, Inc.');
  });

  it('returns mismatch for a different drug', async () => {
    fetchMock.mockResolvedValue(fdaResponse([morphineResult]));
    const result = await performEffect(oystehr, { ndc: '0409-1966-25', medicationId: 'med-catalog' });
    expect(result.status).toBe('mismatch');
    expect(result.product?.name).toContain('Morphine');
  });

  it('returns not-found for an unknown or malformed NDC', async () => {
    fetchMock.mockResolvedValue(fdaNotFound());
    expect((await performEffect(oystehr, { ndc: '72572-160-99', medicationId: 'med-catalog' })).status).toBe(
      'not-found'
    );
    expect((await performEffect(oystehr, { ndc: 'abc', medicationId: 'med-catalog' })).status).toBe('not-found');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns unavailable instead of failing when openFDA is down or slow', async () => {
    fetchMock.mockRejectedValue(Object.assign(new Error('aborted'), { name: 'TimeoutError' }));
    expect((await performEffect(oystehr, { ndc: '72572-160-25', medicationId: 'med-catalog' })).status).toBe(
      'unavailable'
    );
    fetchMock.mockResolvedValue({ ok: false, status: 500 } as Response);
    expect((await performEffect(oystehr, { ndc: '72572-160-25', medicationId: 'med-catalog' })).status).toBe(
      'unavailable'
    );
  });

  it('rejects a Medication that is not a catalog drug', async () => {
    const notCatalog = {
      fhir: { get: vi.fn().mockResolvedValue({ ...catalog, identifier: [] }) },
    } as unknown as Oystehr;
    await expect(performEffect(notCatalog, { ndc: '72572-160-25', medicationId: 'x' })).rejects.toMatchObject({
      code: expect.any(Number),
    });
  });
});

/** A catalog vaccine: the vaccine type, its name and its CVX code. */
const catalogVaccine = (cvx: string, name: string): Medication => ({
  resourceType: 'Medication',
  id: 'vaccine-catalog',
  identifier: [
    { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_VACCINE_TYPE_CODE },
    { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: name },
  ],
  status: 'active',
  code: { coding: [{ system: CVX_CODE_SYSTEM_URL, code: cvx }] },
});

describe('lookupVaccineNdc', () => {
  it('matches a box of the catalog vaccine and names its product and manufacturer', () => {
    expect(lookupVaccineNdc('00006-4681-00', '03')).toEqual({
      status: 'match',
      comparedBy: 'cvx',
      product: {
        packageNdc: '00006-4681-00',
        name: 'M-M-R II',
        brandName: 'M-M-R II',
        manufacturer: 'Merck and Co., Inc.',
        rxcuis: [],
      },
      vaccine: { cvx: '03', vaccineName: 'MMR', mvx: 'MSD' },
    });
  });

  it('finds the box by its unit-of-use NDC and by every usual spelling', () => {
    for (const ndc of ['00006-4681-01', '0006-4681-01', '00006468101', '0006468101', ' 0006-4681-00 ']) {
      expect(lookupVaccineNdc(ndc, '03'), ndc).toMatchObject({
        status: 'match',
        product: { packageNdc: '00006-4681-00' },
      });
    }
  });

  it('says which vaccine a box of another vaccine is', () => {
    // an M-M-R II box received under Tdap
    expect(lookupVaccineNdc('00006-4681-00', '115')).toMatchObject({
      status: 'mismatch',
      comparedBy: 'cvx',
      vaccine: { cvx: '03', vaccineName: 'MMR', mvx: 'MSD' },
    });
  });

  it('is a mismatch when the catalog entry has no CVX code to compare with', () => {
    expect(lookupVaccineNdc('00006-4681-00', undefined).status).toBe('mismatch');
  });

  it('is not-found for an NDC the crosswalk does not have, or for something that is not an NDC', () => {
    expect(lookupVaccineNdc('99999-9999-99', '03')).toEqual({ status: 'not-found' });
    expect(lookupVaccineNdc('M-M-R II', '03')).toEqual({ status: 'not-found' });
  });

  // Known gap: BRR is Inactive in CDC's MVX list, so the box's labeler stands in for the manufacturer's name.
  it('names the labeler when the manufacturer is not in the manufacturers list', () => {
    expect(lookupVaccineNdc('51285-0138-50', '143')).toMatchObject({
      status: 'match',
      product: { manufacturer: "Teva Women's Health, Inc." },
      vaccine: { mvx: 'BRR' },
    });
  });
});

describe('lookup-ndc - performEffect for a catalog vaccine', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const oystehrWith = (medication: Medication): Oystehr =>
    ({ fhir: { get: vi.fn().mockResolvedValue(medication) } }) as unknown as Oystehr;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('looks the box up in the CDC crosswalk by the vaccine CVX code, never in the FDA directory', async () => {
    const result = await performEffect(oystehrWith(catalogVaccine('03', 'MMR')), {
      ndc: '0006-4681-00',
      medicationId: 'vaccine-catalog',
    });
    expect(result).toMatchObject({ status: 'match', comparedBy: 'cvx', vaccine: { cvx: '03', mvx: 'MSD' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns mismatch for a box of another vaccine and not-found for an unknown NDC', async () => {
    const oystehr = oystehrWith(catalogVaccine('115', 'Tdap'));
    expect(await performEffect(oystehr, { ndc: '00006-4681-00', medicationId: 'vaccine-catalog' })).toMatchObject({
      status: 'mismatch',
      vaccine: { vaccineName: 'MMR' },
    });
    expect(await performEffect(oystehr, { ndc: '99999-9999-99', medicationId: 'vaccine-catalog' })).toEqual({
      status: 'not-found',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a retired config vaccine, which has the vaccine type but no CVX code', async () => {
    const retired = { ...catalogVaccine('03', 'MMR - Standard Admin'), code: undefined };
    await expect(
      performEffect(oystehrWith(retired), { ndc: '00006-4681-00', medicationId: 'x' })
    ).rejects.toMatchObject({ code: expect.any(Number) });
  });
});
