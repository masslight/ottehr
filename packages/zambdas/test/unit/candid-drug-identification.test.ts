import { MedicationAdministration, Procedure } from 'fhir/r4b';
import { IMMUNIZATION_ORDER_TAG_CODE, IMMUNIZATION_ORDER_TAG_SYSTEM } from 'utils/lib/fhir/medication-administration';
import {
  MEDICATION_ADMINISTRATION_IN_PERSON_RESOURCE_CODE,
  MEDICATION_ADMINISTRATION_IN_PERSON_RESOURCE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { describe, expect, it } from 'vitest';
import { buildDrugIdentification, mapMedicationUnitToCandid } from '../../src/shared/candid';

const CODE_SYSTEM_NDC = 'http://hl7.org/fhir/sid/ndc';

// ── Fixtures ───────────────────────────────────────────────────────────────────

function makeProcedure(partOfMaId?: string, cptCode = '90471'): Procedure {
  return {
    resourceType: 'Procedure',
    status: 'completed',
    subject: { reference: 'Patient/patient-1' },
    ...(partOfMaId != null ? { partOf: [{ reference: `MedicationAdministration/${partOfMaId}` }] } : {}),
    code: { coding: [{ system: 'http://www.ama-assn.org/go/cpt', code: cptCode }] },
  };
}

function makeMedicationAdministration(opts: {
  id: string;
  ndcCode?: string;
  dose?: number;
  doseUnit?: string;
  cptCodes?: { code: string; display: string; isMedication?: boolean }[];
}): MedicationAdministration {
  return {
    resourceType: 'MedicationAdministration',
    id: opts.id,
    meta: {
      tag: [
        {
          system: MEDICATION_ADMINISTRATION_IN_PERSON_RESOURCE_SYSTEM,
          code: MEDICATION_ADMINISTRATION_IN_PERSON_RESOURCE_CODE,
        },
      ],
    },
    status: 'completed',
    subject: { reference: 'Patient/patient-1' },
    medicationReference: { reference: 'Medication/med-1' },
    effectiveDateTime: '2026-05-01T10:00:00Z',
    ...(opts.cptCodes != null
      ? {
          extension: [
            {
              url: 'https://fhir.ottehr.com/Extension/medication-cpt-codes',
              valueString: JSON.stringify(opts.cptCodes),
            },
          ],
        }
      : {}),
    contained: opts.ndcCode
      ? [
          {
            resourceType: 'Medication',
            id: 'med-1',
            code: {
              coding: [
                { system: CODE_SYSTEM_NDC, code: opts.ndcCode },
                { system: 'http://www.nlm.nih.gov/research/umls/rxnorm', code: '12345', display: 'Test Drug' },
              ],
            },
          },
        ]
      : [],
    dosage:
      opts.dose != null && opts.doseUnit != null ? { dose: { value: opts.dose, unit: opts.doseUnit } } : undefined,
  };
}

// ── buildDrugIdentification ────────────────────────────────────────────────────

describe('buildDrugIdentification', () => {
  it('returns correct DrugIdentification for a procedure linked to an MA with NDC and dosage', () => {
    const ma = makeMedicationAdministration({ id: 'ma-1', ndcCode: '12345-6789-01', dose: 2.5, doseUnit: 'ml' });
    const procedure = makeProcedure('ma-1');

    const result = buildDrugIdentification(procedure, [ma]);

    expect(result).toEqual({
      serviceIdQualifier: 'N4',
      nationalDrugCode: '12345-6789-01',
      nationalDrugUnitCount: '2.5',
      measurementUnitCode: 'ML',
    });
  });

  it('sends a dose in mcg as mg, since Candid has no mcg unit', () => {
    const ma = makeMedicationAdministration({ id: 'ma-1', ndcCode: '00487-9501-25', dose: 50, doseUnit: 'mcg' });

    expect(buildDrugIdentification(makeProcedure('ma-1'), [ma])).toEqual({
      serviceIdQualifier: 'N4',
      nationalDrugCode: '00487-9501-25',
      nationalDrugUnitCount: '0.05',
      measurementUnitCode: 'ME',
    });
  });

  it('returns undefined when procedure has no partOf', () => {
    const ma = makeMedicationAdministration({ id: 'ma-1', ndcCode: '12345-6789-01', dose: 1, doseUnit: 'mg' });
    const procedure = makeProcedure(); // no partOf

    expect(buildDrugIdentification(procedure, [ma])).toBeUndefined();
  });

  it('returns undefined when partOf does not reference a MedicationAdministration', () => {
    const ma = makeMedicationAdministration({ id: 'ma-1', ndcCode: '12345-6789-01', dose: 1, doseUnit: 'mg' });
    const procedure: Procedure = {
      resourceType: 'Procedure',
      status: 'completed',
      subject: { reference: 'Patient/patient-1' },
      partOf: [{ reference: 'Procedure/some-other-procedure' }],
    };

    expect(buildDrugIdentification(procedure, [ma])).toBeUndefined();
  });

  it('returns undefined when the referenced MA is not in the provided array', () => {
    const ma = makeMedicationAdministration({ id: 'ma-2', ndcCode: '12345-6789-01', dose: 1, doseUnit: 'mg' });
    const procedure = makeProcedure('ma-999'); // different ID

    expect(buildDrugIdentification(procedure, [ma])).toBeUndefined();
  });

  it('returns undefined for a line written by an immunization order, even when its Medication has an NDC', () => {
    const ma: MedicationAdministration = {
      ...makeMedicationAdministration({ id: 'ma-1', ndcCode: '12345-6789-01', dose: 0.5, doseUnit: 'ml' }),
      meta: { tag: [{ system: IMMUNIZATION_ORDER_TAG_SYSTEM, code: IMMUNIZATION_ORDER_TAG_CODE }] },
    };

    expect(buildDrugIdentification(makeProcedure('ma-1'), [ma])).toBeUndefined();
  });

  it('returns undefined when medicationAdministrations array is empty', () => {
    const procedure = makeProcedure('ma-1');

    expect(buildDrugIdentification(procedure, [])).toBeUndefined();
  });

  it('returns undefined when MA has no contained medication', () => {
    const ma = makeMedicationAdministration({ id: 'ma-1' }); // no ndcCode → no contained medication
    const procedure = makeProcedure('ma-1');

    expect(buildDrugIdentification(procedure, [ma])).toBeUndefined();
  });

  it('returns undefined when contained medication has no NDC coding', () => {
    const ma: MedicationAdministration = {
      ...makeMedicationAdministration({ id: 'ma-1' }),
      contained: [
        {
          resourceType: 'Medication',
          id: 'med-1',
          code: {
            coding: [{ system: 'http://www.nlm.nih.gov/research/umls/rxnorm', code: '12345', display: 'Test Drug' }],
          },
        },
      ],
    };
    const procedure = makeProcedure('ma-1');

    expect(buildDrugIdentification(procedure, [ma])).toBeUndefined();
  });

  it('defaults nationalDrugUnitCount to "1" and measurementUnitCode to "UN" when MA has no dosage', () => {
    const ma = makeMedicationAdministration({ id: 'ma-1', ndcCode: '12345-6789-01' }); // no dose/unit
    const procedure = makeProcedure('ma-1');

    const result = buildDrugIdentification(procedure, [ma]);

    expect(result).toEqual({
      serviceIdQualifier: 'N4',
      nationalDrugCode: '12345-6789-01',
      nationalDrugUnitCount: '1',
      measurementUnitCode: 'UN',
    });
  });

  it('picks the correct MA when multiple are in the array', () => {
    const ma1 = makeMedicationAdministration({ id: 'ma-1', ndcCode: '00000-0001-01', dose: 1, doseUnit: 'mg' });
    const ma2 = makeMedicationAdministration({ id: 'ma-2', ndcCode: '00000-0002-02', dose: 5, doseUnit: 'ml' });
    const procedure = makeProcedure('ma-2');

    const result = buildDrugIdentification(procedure, [ma1, ma2]);

    expect(result?.nationalDrugCode).toBe('00000-0002-02');
    expect(result?.nationalDrugUnitCount).toBe('5');
    expect(result?.measurementUnitCode).toBe('ML');
  });

  it('uses the first MedicationAdministration partOf reference when procedure has multiple partOf entries', () => {
    const ma1 = makeMedicationAdministration({ id: 'ma-1', ndcCode: '11111-1111-11', dose: 3, doseUnit: 'g' });
    const ma2 = makeMedicationAdministration({ id: 'ma-2', ndcCode: '22222-2222-22', dose: 1, doseUnit: 'unit' });
    const procedure: Procedure = {
      resourceType: 'Procedure',
      status: 'completed',
      subject: { reference: 'Patient/patient-1' },
      partOf: [{ reference: 'MedicationAdministration/ma-1' }, { reference: 'MedicationAdministration/ma-2' }],
    };

    const result = buildDrugIdentification(procedure, [ma1, ma2]);

    expect(result?.nationalDrugCode).toBe('11111-1111-11');
  });

  it('attaches the NDC only to the designated medication code, not the supporting CPT codes', () => {
    const ma = makeMedicationAdministration({
      id: 'ma-1',
      ndcCode: '12345-6789-01',
      dose: 2,
      doseUnit: 'ml',
      cptCodes: [
        { code: 'J1200', display: 'Drug code', isMedication: true },
        { code: '96372', display: 'Injection admin' },
      ],
    });

    const drugResult = buildDrugIdentification(makeProcedure('ma-1', 'J1200'), [ma]);
    expect(drugResult?.nationalDrugCode).toBe('12345-6789-01');

    const supportingResult = buildDrugIdentification(makeProcedure('ma-1', '96372'), [ma]);
    expect(supportingResult).toBeUndefined();
  });

  it('falls back to the first CPT entry as the drug code when none is designated', () => {
    const ma = makeMedicationAdministration({
      id: 'ma-1',
      ndcCode: '12345-6789-01',
      cptCodes: [
        { code: 'J1200', display: 'Drug code' },
        { code: '96372', display: 'Injection admin' },
      ],
    });

    expect(buildDrugIdentification(makeProcedure('ma-1', 'J1200'), [ma])?.nationalDrugCode).toBe('12345-6789-01');
    expect(buildDrugIdentification(makeProcedure('ma-1', '96372'), [ma])).toBeUndefined();
  });

  it('does not throw when the CPT codes extension holds valid JSON that is not an array', () => {
    const ma: MedicationAdministration = {
      ...makeMedicationAdministration({ id: 'ma-1', ndcCode: '12345-6789-01', dose: 2, doseUnit: 'ml' }),
      extension: [{ url: 'https://fhir.ottehr.com/Extension/medication-cpt-codes', valueString: '{}' }],
    };

    const result = buildDrugIdentification(makeProcedure('ma-1'), [ma]);

    // Malformed extension is ignored → legacy behavior: NDC attaches to the MA-linked line
    expect(result?.nationalDrugCode).toBe('12345-6789-01');
  });
});

// ── mapMedicationUnitToCandid ──────────────────────────────────────────────────

describe('mapMedicationUnitToCandid', () => {
  it('maps "mg" to Milligram ("ME")', () => {
    expect(mapMedicationUnitToCandid('mg')).toBe('ME');
  });

  it('maps "ml" to Milliliters ("ML")', () => {
    expect(mapMedicationUnitToCandid('ml')).toBe('ML');
  });

  it('maps "g" to Grams ("GR")', () => {
    expect(mapMedicationUnitToCandid('g')).toBe('GR');
  });

  it('maps "cc" to Milliliters ("ML") — cubic centimeters ≈ mL', () => {
    expect(mapMedicationUnitToCandid('cc')).toBe('ML');
  });

  it('maps "unit" to Units ("UN")', () => {
    expect(mapMedicationUnitToCandid('unit')).toBe('UN');
  });

  it('maps "application" to Units ("UN")', () => {
    expect(mapMedicationUnitToCandid('application')).toBe('UN');
  });
});
