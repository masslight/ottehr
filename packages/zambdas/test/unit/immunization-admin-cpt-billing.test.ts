// Immunization admin CPT codes on the claim (OTR-3949): 90460 ×1 + 90461 ×5 per vaccine (Vaxelis, Prevnar 20,
// RotaTeq) at one well visit. Exercises the real administerImmunizationOrder and candid's getBillableUnitsForProcedure with an
// in-memory Oystehr.
import Oystehr from '@oystehr/sdk';
import { Medication, MedicationAdministration, Practitioner, Procedure } from 'fhir/r4b';
import { CPT_BILLABLE_UNITS_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { IMMUNIZATION_ORDER_TAG_CODE, IMMUNIZATION_ORDER_TAG_SYSTEM } from 'utils/lib/fhir/medication-administration';
import { AdministerImmunizationOrderRequest, ImmunizationCptCode } from 'utils/lib/types/data/immunization/types';
import { describe, expect, it } from 'vitest';
import { administerImmunizationOrder } from '../../src/ehr/immunization/administer-order/index';
import { CONTAINED_MEDICATION_ID, validateAdministrationDetailsValues } from '../../src/ehr/immunization/common';
import { mapMedicationAdministrationToImmunizationOrder } from '../../src/ehr/immunization/get-orders';
import { getBillableUnitsForProcedure } from '../../src/shared/candid';

const C90460: ImmunizationCptCode = { code: '90460', display: 'Imm admin thru 18yr any rte 1st/only component' };
const C90461: ImmunizationCptCode = { code: '90461', display: 'Imm admin thru 18yr any rte addl component' };

const makeMA = (id: string): MedicationAdministration =>
  ({
    resourceType: 'MedicationAdministration',
    id,
    meta: { tag: [{ system: IMMUNIZATION_ORDER_TAG_SYSTEM, code: IMMUNIZATION_ORDER_TAG_CODE }] },
    status: 'in-progress',
    subject: { reference: 'Patient/maya' },
    context: { reference: 'Encounter/enc-1' },
    medicationReference: { reference: `#${CONTAINED_MEDICATION_ID}` },
    performer: [],
    contained: [{ resourceType: 'Medication', id: CONTAINED_MEDICATION_ID, extension: [] }],
  }) as MedicationAdministration;

const practitioner: Practitioner = {
  resourceType: 'Practitioner',
  id: 'nurse-1',
  name: [{ given: ['N'], family: 'Urse' }],
};
const vaccine: Medication = { resourceType: 'Medication', id: 'vax', code: { text: 'vax' } };

function makeFakeOystehr(mas: Record<string, MedicationAdministration>): {
  oystehr: Oystehr;
  procedures: Procedure[];
} {
  const procedures: Procedure[] = [];
  const fhir = {
    get: async ({ resourceType, id }: { resourceType: string; id: string }) => {
      if (resourceType === 'MedicationAdministration') return structuredClone(mas[id]);
      if (resourceType === 'Medication') return structuredClone(vaccine);
      if (resourceType === 'Practitioner') return structuredClone(practitioner);
      if (resourceType === 'Patient') return { resourceType: 'Patient', id, birthDate: '2026-07-08' };
      throw new Error(`unexpected get ${resourceType}/${id}`);
    },
    transaction: async ({ requests }: { requests: any[] }) => {
      for (const r of requests) {
        if (r.method === 'PUT' && r.resource.resourceType === 'MedicationAdministration')
          mas[r.resource.id] = r.resource;
      }
      return { entry: [] };
    },
    // honors the encounter and part-of params, so the search behaves like the server's for either dedup scope
    search: async ({ resourceType, params }: { resourceType: string; params: { name: string; value: string }[] }) => {
      const partOf = params.find((p) => p.name === 'part-of')?.value;
      const encounter = params.find((p) => p.name === 'encounter')?.value;
      const result =
        resourceType === 'Procedure'
          ? procedures.filter(
              (p) =>
                (!partOf || p.partOf?.some((ref) => ref.reference === partOf)) &&
                (!encounter || p.encounter?.reference === encounter) &&
                p.meta?.tag?.some((t) => t.code === 'cpt-code')
            )
          : [];
      return { unbundle: () => result };
    },
    create: async (resource: Procedure) => {
      const created = { ...resource, id: `proc-${procedures.length + 1}` };
      procedures.push(created);
      return created;
    },
    update: async (resource: Procedure) => {
      const index = procedures.findIndex((p) => p.id === resource.id);
      procedures[index] = resource;
      return resource;
    },
    delete: async ({ id }: { resourceType: string; id: string }) => {
      procedures.splice(
        procedures.findIndex((p) => p.id === id),
        1
      );
    },
  };
  return { oystehr: { fhir } as unknown as Oystehr, procedures };
}

function adminRequest(
  orderId: string,
  cptCodes: ImmunizationCptCode[],
  type: AdministerImmunizationOrderRequest['type'] = 'administered'
): AdministerImmunizationOrderRequest {
  return {
    orderId,
    type,
    details: {
      // Vaxelis, a vaccine of the list by its CVX code
      medication: { id: '146', name: 'Vaxelis' },
      dose: '0.5',
      units: 'mL',
      route: 'IM',
      location: { name: 'Thigh', code: 'x' },
      orderedProvider: { id: 'p', name: 'Dr. P' },
    },
    administrationDetails: {
      lot: 'L1',
      expDate: '2027-01-01',
      mvx: 'MSD',
      ndc: '00000-0000-00',
      administeredDateTime: '2026-11-10T10:00:00Z',
      visGivenDate: '2026-11-10',
      cptCodes,
    },
  };
}

const linesFor = (procs: Procedure[], code: string): Procedure[] =>
  procs.filter((p) => p.code?.coding?.[0]?.code === code);

describe('Immunization admin CPT billing (Maya well visit)', () => {
  it('each vaccine given bills its own 90460: the dedup is per administration, not per visit', async () => {
    const mas = { vaxelis: makeMA('vaxelis'), prevnar: makeMA('prevnar'), rotateq: makeMA('rotateq') };
    const { oystehr, procedures } = makeFakeOystehr(mas);

    await administerImmunizationOrder(
      oystehr,
      adminRequest('vaxelis', [C90460, { ...C90461, billableUnits: 5 }]),
      practitioner
    );
    await administerImmunizationOrder(oystehr, adminRequest('prevnar', [C90460]), practitioner);
    await administerImmunizationOrder(oystehr, adminRequest('rotateq', [C90460]), practitioner);

    expect(linesFor(procedures, '90460').map((p) => p.partOf?.[0]?.reference)).toEqual([
      'MedicationAdministration/vaxelis',
      'MedicationAdministration/prevnar',
      'MedicationAdministration/rotateq',
    ]);
    expect(linesFor(procedures, '90461')).toHaveLength(1);
  });

  it('a count is saved with the administration and reaches the claim as the quantity', async () => {
    const mas = { vaxelis: makeMA('vaxelis') };
    const { oystehr, procedures } = makeFakeOystehr(mas);

    await administerImmunizationOrder(
      oystehr,
      adminRequest('vaxelis', [C90460, { ...C90461, billableUnits: 5 }]),
      practitioner
    );

    const [p90461] = linesFor(procedures, '90461');
    expect(p90461.code?.coding?.[0]?.extension).toEqual([{ url: CPT_BILLABLE_UNITS_EXTENSION_URL, valueDecimal: 5 }]);
    expect(getBillableUnitsForProcedure(p90461, [mas.vaxelis])).toBe(5);
    expect(getBillableUnitsForProcedure(linesFor(procedures, '90460')[0], [mas.vaxelis])).toBeUndefined();
    // the saved order reads the count back for the details card and the quick pick save
    expect(mapMedicationAdministrationToImmunizationOrder(mas.vaxelis).administrationDetails?.cptCodes).toEqual([
      C90460,
      { ...C90461, billableUnits: 5 },
    ]);
  });

  it('re-administering keeps one line per code and takes the new count', async () => {
    const mas = { vaxelis: makeMA('vaxelis') };
    const { oystehr, procedures } = makeFakeOystehr(mas);

    await administerImmunizationOrder(
      oystehr,
      adminRequest('vaxelis', [C90460, { ...C90461, billableUnits: 5 }]),
      practitioner
    );
    await administerImmunizationOrder(
      oystehr,
      adminRequest('vaxelis', [C90460, { ...C90461, billableUnits: 4 }]),
      practitioner
    );

    expect(procedures).toHaveLength(2);
    expect(getBillableUnitsForProcedure(linesFor(procedures, '90461')[0], [mas.vaxelis])).toBe(4);
  });

  it('re-administering with a code taken off the order removes that line, and adds a new code', async () => {
    const mas = { mmr: makeMA('mmr') };
    const { oystehr, procedures } = makeFakeOystehr(mas);
    const C90707: ImmunizationCptCode = { code: '90707', display: 'MMR vaccine' };
    const C90471: ImmunizationCptCode = { code: '90471', display: 'Imm admin, injection, first vaccine' };

    await administerImmunizationOrder(oystehr, adminRequest('mmr', [C90707, C90460]), practitioner);
    expect(procedures.map((p) => p.code?.coding?.[0]?.code).sort()).toEqual(['90460', '90707']);

    await administerImmunizationOrder(oystehr, adminRequest('mmr', [C90707, C90471]), practitioner);
    expect(procedures.map((p) => p.code?.coding?.[0]?.code).sort()).toEqual(['90471', '90707']);
  });

  it('a code on the visit from another order is not touched when this order changes', async () => {
    const mas = { first: makeMA('first'), second: makeMA('second') };
    const { oystehr, procedures } = makeFakeOystehr(mas);

    await administerImmunizationOrder(oystehr, adminRequest('first', [C90460]), practitioner);
    await administerImmunizationOrder(oystehr, adminRequest('second', [C90460]), practitioner);
    await administerImmunizationOrder(oystehr, adminRequest('second', []), practitioner);

    expect(procedures.map((p) => p.partOf?.[0]?.reference)).toEqual(['MedicationAdministration/first']);
  });

  it('changing an administered order to Not Administered leaves its codes on the visit (open question)', async () => {
    const mas = { vaxelis: makeMA('vaxelis') };
    const { oystehr, procedures } = makeFakeOystehr(mas);

    await administerImmunizationOrder(oystehr, adminRequest('vaxelis', [C90460]), practitioner);
    await administerImmunizationOrder(oystehr, adminRequest('vaxelis', [], 'administered-not'), practitioner);

    expect(linesFor(procedures, '90460')).toHaveLength(1);
  });

  it('rejects a count that is not a positive integer', () => {
    expect(() => validateAdministrationDetailsValues({ cptCodes: [{ ...C90461, billableUnits: 0 }] })).toThrow(
      /positive integer/
    );
    expect(() => validateAdministrationDetailsValues({ cptCodes: [{ ...C90461, billableUnits: 2.5 }] })).toThrow(
      /positive integer/
    );
    expect(() => validateAdministrationDetailsValues({ cptCodes: [{ ...C90461, billableUnits: 5 }] })).not.toThrow();
  });
});
