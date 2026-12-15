import Oystehr from '@oystehr/sdk';
import { performEffect as addCatalogEntry } from '../../src/ehr/configuration/in-house-medications/create-in-house-medication/index';

export const INTEGRATION_ORDER_TEST_CVX = ['115', '141'] as const;
export const EHR_E2E_ORDER_TEST_CVX = ['115', '21', '52'] as const;

export const ensureCatalogVaccine = async (
  oystehrAdmin: Oystehr,
  cvx: (typeof INTEGRATION_ORDER_TEST_CVX)[number]
): Promise<string> => {
  const entry = await addCatalogEntry(oystehrAdmin, { vaccine: { cvx } });
  if (!entry.id) throw new Error(`The catalog entry for CVX ${cvx} came back without an id`);
  return entry.id;
};
