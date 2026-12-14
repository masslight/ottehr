import Oystehr from '@oystehr/sdk';
import { randomUUID } from 'crypto';
import { Medication } from 'fhir/r4b';
import { M2MClientMockType } from 'utils/lib/auth/user-me.helper';
import { getMedicationName } from 'utils/lib/fhir/medication-administration';
import { makeMedicationInventoryExtension } from 'utils/lib/fhir/medication-inventory';
import { VACCINE_DEFAULT_INVENTORY } from 'utils/lib/types/api/config/in-house-medications';
import {
  CVX_CODE_SYSTEM_URL,
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addProcessIdMetaTagToResource, setupIntegrationTest } from '../helpers/integration-test-seed-data-setup';

// Happy path for update-in-house-medication: rename an existing in-house
// Medication. Created in setup; removed afterwards.
describe('update-in-house-medication integration — happy path', () => {
  let oystehrAdmin: Oystehr;
  let oystehrZambdas: Oystehr;
  let cleanup: () => Promise<void>;
  let medication: Medication & { id: string };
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
    medication = created.output as Medication & { id: string };
  }, 60_000);

  afterAll(async () => {
    try {
      if (medication?.id) await oystehrAdmin.fhir.delete({ resourceType: 'Medication', id: medication.id });
    } finally {
      await cleanup();
    }
  });

  it('updates an in-house medication', async () => {
    const name = `IT Medication Updated ${randomUUID().slice(0, 8)}`;
    const response = await oystehrZambdas.zambda.execute({
      id: 'update-in-house-medication',
      medicationID: medication.id,
      name,
      status: 'inactive',
      medispanID,
    });

    expect((response.output as Medication).id).toBe(medication.id);
    const stored = await oystehrAdmin.fhir.get<Medication>({ resourceType: 'Medication', id: medication.id });
    expect(getMedicationName(stored)).toBe(name);
    expect(stored.status).toBe('inactive');
    expect(stored.code).toEqual(medication.code);
  });
});

describe('update-in-house-medication integration — vaccine catalog name', () => {
  let oystehrAdmin: Oystehr;
  let oystehrZambdas: Oystehr;
  let cleanup: () => Promise<void>;
  let vaccine: Medication & { id: string };

  beforeAll(async () => {
    const setup = await setupIntegrationTest('update-in-house-medication.test.ts', M2MClientMockType.provider);
    oystehrAdmin = setup.oystehr;
    oystehrZambdas = setup.oystehrTestUserM2M;
    cleanup = setup.cleanup;
    vaccine = (await oystehrAdmin.fhir.create<Medication>(
      addProcessIdMetaTagToResource(
        {
          resourceType: 'Medication',
          status: 'active',
          identifier: [
            { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_VACCINE_TYPE_CODE },
            { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: `IT Vaccine ${randomUUID().slice(0, 8)}` },
          ],
          code: { coding: [{ system: CVX_CODE_SYSTEM_URL, code: `IT-${randomUUID().slice(0, 8)}` }] },
          extension: [makeMedicationInventoryExtension(VACCINE_DEFAULT_INVENTORY)],
        },
        setup.processId
      ) as Medication
    )) as Medication & { id: string };
  }, 60_000);

  afterAll(async () => {
    try {
      if (vaccine?.id) await oystehrAdmin.fhir.delete({ resourceType: 'Medication', id: vaccine.id });
    } finally {
      await cleanup();
    }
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
