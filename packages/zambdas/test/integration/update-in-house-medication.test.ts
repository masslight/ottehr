import Oystehr from '@oystehr/sdk';
import { randomUUID } from 'crypto';
import { Operation } from 'fast-json-patch';
import { Medication } from 'fhir/r4b';
import { M2MClientMockType } from 'utils/lib/auth/user-me.helper';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { patchWithOptimisticLock } from 'utils/lib/fhir/helpers';
import { getMedicationName } from 'utils/lib/fhir/medication-administration';
import { getMedicationCvx } from 'utils/lib/fhir/medication-inventory';
import {
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { CVX_VACCINES } from 'utils/lib/types/data/immunization/cvx-vaccines.generated';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findVaccineCatalogList } from '../../src/ehr/configuration/in-house-medications/create-in-house-medication/index';
import { setupIntegrationTest } from '../helpers/integration-test-seed-data-setup';

// Happy path for update-in-house-medication: rename an existing in-house
// Medication. Created in setup; removed afterwards.
describe('update-in-house-medication integration — happy path', () => {
  let oystehrAdmin: Oystehr;
  let oystehrZambdas: Oystehr;
  let cleanup: () => Promise<void>;
  let medicationId: string;
  const medispanID = `IT-${randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    const setup = await setupIntegrationTest('update-in-house-medication.test.ts', M2MClientMockType.provider);
    oystehrAdmin = setup.oystehr;
    oystehrZambdas = setup.oystehrTestUserM2M;
    cleanup = setup.cleanup;
    const created = await oystehrZambdas.zambda.execute({
      id: 'create-in-house-medication',
      name: `IT Medication ${randomUUID().slice(0, 8)}`,
      medispanID,
    });
    medicationId = (created.output as { id: string }).id;
  }, 60_000);

  afterAll(async () => {
    try {
      await oystehrAdmin.fhir.delete({ resourceType: 'Medication', id: medicationId });
    } catch {
      // best-effort
    }
    await cleanup();
  });

  it('updates an in-house medication', async () => {
    const response = await oystehrZambdas.zambda.execute({
      id: 'update-in-house-medication',
      medicationID: medicationId,
      name: `IT Medication Updated ${randomUUID().slice(0, 8)}`,
      status: 'active',
      medispanID,
    });
    expect(response.output).toBeDefined();
  });
});

describe('update-in-house-medication integration — vaccine catalog name', () => {
  let oystehrAdmin: Oystehr;
  let oystehrZambdas: Oystehr;
  let cleanup: () => Promise<void>;
  let vaccine: Medication & { id: string };
  let vaccineCvx: string;

  beforeAll(async () => {
    const setup = await setupIntegrationTest('update-in-house-medication.test.ts', M2MClientMockType.provider);
    oystehrAdmin = setup.oystehr;
    oystehrZambdas = setup.oystehrTestUserM2M;
    cleanup = setup.cleanup;
    const inCatalog = new Set(
      (
        await getAllFhirSearchPages<Medication>(
          {
            resourceType: 'Medication',
            params: [{ name: 'identifier', value: `${MEDICATION_TYPE_SYSTEM}|${INVENTORY_VACCINE_TYPE_CODE}` }],
          },
          oystehrAdmin
        )
      ).map(getMedicationCvx)
    );
    const freeCvx = CVX_VACCINES.map((entry) => entry.cvx).filter((cvx) => !inCatalog.has(cvx));
    const cvx = freeCvx[Math.floor(Math.random() * freeCvx.length)];
    if (!cvx) throw new Error('Every CVX in the list already has a catalog entry in this project');
    vaccineCvx = cvx;
    vaccine = (await oystehrZambdas.zambda.execute({ id: 'create-in-house-medication', vaccine: { cvx } }))
      .output as Medication & { id: string };
  }, 60_000);

  afterAll(async () => {
    const failures: string[] = [];
    if (vaccine?.id) {
      const reference = `Medication/${vaccine.id}`;
      try {
        await oystehrAdmin.fhir.delete({ resourceType: 'Medication', id: vaccine.id });
      } catch (e) {
        failures.push(`Failed to delete fixture ${reference}: ${e}`);
      }
      try {
        const catalogList = await findVaccineCatalogList(oystehrAdmin);
        await patchWithOptimisticLock(oystehrAdmin, { ...catalogList, id: catalogList.id! }, (list) => {
          const entries = list.entry ?? [];
          const operations: Operation[] = [];
          for (let i = entries.length - 1; i >= 0; i--) {
            if (entries[i].item.reference === reference) operations.push({ op: 'remove', path: `/entry/${i}` });
          }
          return operations;
        });
      } catch (e) {
        failures.push(
          `Failed to remove the CVX ${vaccineCvx} entry for fixture ${reference} from the vaccine catalog List: ${e}`
        );
      }
    }
    await cleanup();
    if (failures.length) throw new Error(failures.join('\n'));
  });

  it('refuses to rename a vaccine and writes nothing else from the same request', async () => {
    await expect(
      oystehrZambdas.zambda.execute({
        id: 'update-in-house-medication',
        medicationID: vaccine.id,
        name: `IT Renamed Vaccine ${randomUUID().slice(0, 8)}`,
        status: 'inactive',
      })
    ).rejects.toMatchObject({ message: "The name of a vaccine in the catalog can't be changed." });

    const stored = await oystehrAdmin.fhir.get<Medication>({ resourceType: 'Medication', id: vaccine.id });
    expect(getMedicationName(stored)).toBe(getMedicationName(vaccine));
    expect(stored.status).toBe('active');
    expect(stored.meta?.versionId).toBe(vaccine.meta?.versionId);
  });
});
