import Oystehr from '@oystehr/sdk';
import { performEffect as createCatalogEntry } from '../../src/ehr/configuration/in-house-medications/create-in-house-medication/index';

/**
 * The vaccines the immunization order integration tests order. An immunization can only be ordered for a vaccine
 * in the practice's catalog, so each of those tests makes sure its vaccine is there first. The entries are shared
 * by every test run on the project and are left in place: the catalog holds one entry per CVX code, and deleting
 * one under another run would fail that run's orders. Tests that add and remove catalog vaccines of their own
 * (create-in-house-medication) keep off these codes.
 */
export const ORDER_TEST_VACCINE_CVX = ['115', '141'] as const;

/** Adds the vaccine to the project's catalog unless it is already there, active. Safe to call concurrently. */
export const ensureCatalogVaccine = async (
  oystehrAdmin: Oystehr,
  cvx: (typeof ORDER_TEST_VACCINE_CVX)[number]
): Promise<void> => {
  await createCatalogEntry(oystehrAdmin, { vaccine: { cvx } });
};
