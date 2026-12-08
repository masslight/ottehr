import Oystehr from '@oystehr/sdk';
import { Medication } from 'fhir/r4b';
import {
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { describe, expect, it, vi } from 'vitest';
import { getVaccines, validateRequestParameters } from '../../src/ehr/immunization/get-vaccines';
import { makeCatalogVaccine, searchPage } from '../helpers/vaccine-catalog';
import { createMockZambdaInput } from './validate-request-parameters/helpers';

const mockOystehr = (medications: Medication[]): { oystehr: Oystehr; search: ReturnType<typeof vi.fn> } => {
  const search = vi.fn().mockResolvedValue(searchPage(medications));
  return { oystehr: { fhir: { search } } as unknown as Oystehr, search };
};

describe('get-vaccines', () => {
  it('searches the active catalog vaccines with a fixed query the request cannot change', async () => {
    const { oystehr, search } = mockOystehr([]);

    await getVaccines(oystehr);

    expect(search).toHaveBeenCalledTimes(1);
    const { resourceType, params } = search.mock.calls[0][0];
    expect(resourceType).toBe('Medication');
    expect(params).toEqual(
      expect.arrayContaining([
        { name: 'identifier', value: `${MEDICATION_TYPE_SYSTEM}|${INVENTORY_VACCINE_TYPE_CODE}` },
        { name: 'status', value: 'active' },
      ])
    );
  });

  it('returns the catalog id, name and CVX of each vaccine, sorted by name', async () => {
    const { oystehr } = mockOystehr([makeCatalogVaccine('115'), makeCatalogVaccine('03'), makeCatalogVaccine('20')]);

    expect(await getVaccines(oystehr)).toEqual({
      vaccines: [
        { id: 'catalog-20', name: 'DTaP', cvx: '20' },
        { id: 'catalog-03', name: 'MMR', cvx: '03' },
        { id: 'catalog-115', name: 'Tdap', cvx: '115' },
      ],
    });
  });

  it('leaves out what is not an active catalog vaccine, whatever the search returns', async () => {
    const tdap = makeCatalogVaccine('115');
    const { oystehr } = mockOystehr([
      tdap,
      // removed from the catalog
      makeCatalogVaccine('03', { status: 'inactive' }),
      // one of the config vaccines that predate the catalog: the vaccine type and a name, no CVX
      {
        resourceType: 'Medication',
        id: 'old-config-dtap',
        status: 'active',
        identifier: [
          { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_VACCINE_TYPE_CODE },
          { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: 'DTaP (Infanrix/Daptacel)' },
        ],
      },
      // no name, no id
      { ...makeCatalogVaccine('20'), identifier: [tdap.identifier![0]] },
      { ...makeCatalogVaccine('21'), id: undefined },
    ]);

    expect(await getVaccines(oystehr)).toEqual({ vaccines: [{ id: 'catalog-115', name: 'Tdap', cvx: '115' }] });
  });

  it('takes no parameters: the body is not read, the secrets are passed through', () => {
    const secrets = { PROJECT_API: 'https://project.api' } as any;

    expect(validateRequestParameters(createMockZambdaInput({ resourceType: 'Patient' }, { secrets }))).toEqual({
      secrets,
    });
    expect(validateRequestParameters(createMockZambdaInput(null, { secrets }))).toEqual({ secrets });
  });
});
