import Oystehr from '@oystehr/sdk';
import { randomUUID } from 'crypto';
import { Medication } from 'fhir/r4b';
import { M2MClientMockType } from 'utils/lib/auth/user-me.helper';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { getMedicationCvx } from 'utils/lib/fhir/medication-inventory';
import {
  CVX_CODE_SYSTEM_URL,
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { CVX_VACCINES } from 'utils/lib/types/data/immunization/cvx-vaccines.generated';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createVaccine } from '../../src/ehr/configuration/in-house-medications/create-in-house-medication/index';
import { setupIntegrationTest } from '../helpers/integration-test-seed-data-setup';

// Happy path for create-in-house-medication: create an in-house Medication.
// The created Medication is removed afterwards.
describe('create-in-house-medication integration — happy path', () => {
  let oystehrAdmin: Oystehr;
  let oystehrZambdas: Oystehr;
  let cleanup: () => Promise<void>;
  let medicationId: string | undefined;

  beforeAll(async () => {
    const setup = await setupIntegrationTest('create-in-house-medication.test.ts', M2MClientMockType.provider);
    oystehrAdmin = setup.oystehr;
    oystehrZambdas = setup.oystehrTestUserM2M;
    cleanup = setup.cleanup;
  }, 60_000);

  afterAll(async () => {
    if (medicationId) {
      try {
        await oystehrAdmin.fhir.delete({ resourceType: 'Medication', id: medicationId });
      } catch {
        // best-effort
      }
    }
    await cleanup();
  });

  it('creates an in-house medication', async () => {
    const response = await oystehrZambdas.zambda.execute({
      id: 'create-in-house-medication',
      name: `IT Medication ${randomUUID().slice(0, 8)}`,
      medispanID: `IT-${randomUUID().slice(0, 8)}`,
    });
    const output = response.output as { id: string };
    expect(output).toBeDefined();
    expect(typeof output.id).toBe('string');
    medicationId = output.id;
  });
});

describe('create-in-house-medication integration — one catalog entry per CVX under concurrent adds', () => {
  let oystehrAdmin: Oystehr;
  let oystehrZambdas: Oystehr;
  let cleanup: () => Promise<void>;
  const usedCvx = new Set<string>();
  let freeCvx: string[] = [];

  const catalogVaccines = async (cvx?: string): Promise<Medication[]> =>
    getAllFhirSearchPages<Medication>(
      {
        resourceType: 'Medication',
        params: [
          { name: 'identifier', value: `${MEDICATION_TYPE_SYSTEM}|${INVENTORY_VACCINE_TYPE_CODE}` },
          ...(cvx ? [{ name: 'code', value: `${CVX_CODE_SYSTEM_URL}|${cvx}` }] : []),
        ],
      },
      oystehrAdmin
    );

  const takeFreeCvx = (): string => {
    const [cvx] = freeCvx.splice(Math.floor(Math.random() * freeCvx.length), 1);
    if (!cvx) throw new Error('Every CVX in the list already has a catalog entry in this project');
    usedCvx.add(cvx);
    return cvx;
  };

  const addVaccine = async (cvx: string): Promise<Medication> =>
    (await oystehrZambdas.zambda.execute({ id: 'create-in-house-medication', vaccine: { cvx } })).output as Medication;

  beforeAll(async () => {
    const setup = await setupIntegrationTest('create-in-house-medication.test.ts', M2MClientMockType.provider);
    oystehrAdmin = setup.oystehr;
    oystehrZambdas = setup.oystehrTestUserM2M;
    cleanup = setup.cleanup;
    const inCatalog = new Set((await catalogVaccines()).map(getMedicationCvx));
    freeCvx = CVX_VACCINES.map((vaccine) => vaccine.cvx).filter((cvx) => !inCatalog.has(cvx));
  }, 60_000);

  afterAll(async () => {
    for (const cvx of usedCvx) {
      for (const medication of await catalogVaccines(cvx)) {
        await oystehrAdmin.fhir.delete({ resourceType: 'Medication', id: medication.id! }).catch(() => undefined);
      }
    }
    await cleanup();
  }, 60_000);

  it('two adds of the same vaccine at once leave at most one catalog entry, the one every successful add returns', async () => {
    const cvx = takeFreeCvx();

    const results = await Promise.allSettled([addVaccine(cvx), addVaccine(cvx)]);

    const stored = await catalogVaccines(cvx);
    expect(stored.length).toBeLessThanOrEqual(1);
    for (const result of results) {
      if (result.status === 'fulfilled') expect(result.value.id).toBe(stored[0]?.id);
      else expect(result.reason).toMatchObject({ message: expect.stringContaining('at the same time') });
    }
  });

  it('an add whose entry lands just after another add of the same vaccine removes its own entry and says so', async () => {
    const cvx = takeFreeCvx();
    let competing: Medication | undefined;
    const create = oystehrAdmin.fhir.create.bind(oystehrAdmin.fhir);
    const spy = vi
      .spyOn(oystehrAdmin.fhir, 'create')
      .mockImplementationOnce(async (...args: Parameters<typeof create>) => {
        competing = await addVaccine(cvx);
        return create(...args);
      });

    try {
      await expect(createVaccine(oystehrAdmin, cvx)).rejects.toMatchObject({
        message: expect.stringContaining('at the same time'),
      });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }

    expect((await catalogVaccines(cvx)).map((medication) => medication.id)).toEqual([competing?.id]);
  });
});
