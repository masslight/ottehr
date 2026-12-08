// Immunization records: doses administered externally, recorded straight into the patient's history, listed there
// and removed from it.
import Oystehr from '@oystehr/sdk';
import { Immunization } from 'fhir/r4b';
import { DateTime } from 'luxon';
import {
  IMMUNIZATION_ADMINISTRATION_IDENTIFIER_SYSTEM,
  IMMUNIZATION_INFORMATION_SOURCE_SYSTEM,
  IMMUNIZATION_ORIGIN_SYSTEM,
  immunizationToRecord,
  isExternalImmunization,
} from 'utils/lib/fhir/immunization';
import { CVX_CODE_SYSTEM_URL, MVX_CODE_SYSTEM_URL } from 'utils/lib/types/api/medication-administration.constants';
import { APIErrorCode } from 'utils/lib/types/errors';
import { describe, expect, it, vi } from 'vitest';
import { deleteExternalImmunization } from '../../src/ehr/immunization/delete-external-dose/index';
import { getPatientImmunizations } from '../../src/ehr/immunization/get-patient-immunizations/index';
import { recordExternalImmunization } from '../../src/ehr/immunization/record-external-dose/index';
import {
  buildExternalImmunization,
  buildPatientImmunizationsResponse,
  EXTERNAL_IMMUNIZATION_REMOVED_NOTE,
  removeExternalImmunization,
  validateExternalImmunizationDetails,
} from '../../src/ehr/immunization/records';

const NOW = DateTime.fromISO('2026-11-11T09:00:00.000Z');
const patient = { reference: 'Patient/maya' };
const encounter = { reference: 'Encounter/enc-1' };
const nurse = { reference: 'Practitioner/nurse-1', display: 'J. Nurse' };

const externalDose = (id: string, details: Parameters<typeof buildExternalImmunization>[0]): Immunization => ({
  ...buildExternalImmunization(details, patient, encounter, nurse, NOW),
  id,
});

// A dose given here, as the history will hold it once administered orders write their Immunization.
const doseGivenHere: Immunization = {
  resourceType: 'Immunization',
  id: 'given',
  identifier: [{ system: IMMUNIZATION_ADMINISTRATION_IDENTIFIER_SYSTEM, value: 'order-1' }],
  status: 'completed',
  primarySource: true,
  vaccineCode: { coding: [{ system: CVX_CODE_SYSTEM_URL, code: '120' }], text: 'Pentacel (DTaP-IPV/Hib)' },
  patient,
  encounter,
  occurrenceDateTime: '2026-11-10T10:15:00.000Z',
  recorded: '2026-11-10T10:16:00.000Z',
};

describe('external doses', () => {
  it('needs the vaccine, a real past date when given and a known source', () => {
    expect(() => validateExternalImmunizationDetails({})).toThrow(/vaccine.name/);
    expect(() => validateExternalImmunizationDetails({ vaccine: { name: 'DTaP' }, dateGiven: 'yesterday' })).toThrow(
      /not a valid date/
    );
    expect(() =>
      validateExternalImmunizationDetails({
        vaccine: { name: 'DTaP' },
        dateGiven: DateTime.now().plus({ days: 1 }).toISODate(),
      })
    ).toThrow(/future/);
    expect(() => validateExternalImmunizationDetails({ vaccine: { name: 'DTaP' }, source: 'hearsay' })).toThrow(
      /Unknown source/
    );
    expect(() => validateExternalImmunizationDetails({ vaccine: { name: 'DTaP', id: '../Patient' } })).toThrow(
      /not a valid id/
    );
    expect(
      validateExternalImmunizationDetails({
        vaccine: { id: '20', name: ' DTaP ' },
        dateGiven: '2026-03-02',
        place: 'Mercy Pediatrics',
        source: 'written-record',
        cvx: '20',
      })
    ).toEqual({
      vaccine: { id: '20', name: 'DTaP' },
      cvx: '20',
      dateGiven: '2026-03-02',
      place: 'Mercy Pediatrics',
      source: 'written-record',
      lot: undefined,
      manufacturer: undefined,
      mvx: undefined,
    });
  });

  it('is an Immunization only: primary source false, the source coded from NIP001 and HL7, the date or "unknown"', () => {
    const dated = buildExternalImmunization(
      {
        vaccine: { name: 'DTaP' },
        cvx: '20',
        dateGiven: '2026-03-02',
        place: 'Mercy Pediatrics',
        source: 'written-record',
      },
      patient,
      encounter,
      nurse,
      NOW
    );
    expect(dated).toEqual({
      resourceType: 'Immunization',
      status: 'completed',
      primarySource: false,
      reportOrigin: {
        coding: [
          {
            system: IMMUNIZATION_INFORMATION_SOURCE_SYSTEM,
            code: '03',
            display: "Historical information - from parent's written record",
          },
          { system: IMMUNIZATION_ORIGIN_SYSTEM, code: 'record', display: 'Written Record' },
        ],
        text: 'a written record',
      },
      vaccineCode: { coding: [{ system: CVX_CODE_SYSTEM_URL, code: '20' }], text: 'DTaP' },
      patient,
      encounter,
      occurrenceDateTime: '2026-03-02',
      recorded: NOW.toISO(),
      location: { display: 'Mercy Pediatrics' },
      performer: [
        {
          function: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0443', code: 'EP' }] },
          actor: nurse,
        },
      ],
    });

    const undated = buildExternalImmunization({ vaccine: { name: 'MMR' } }, patient, encounter, nurse, NOW);
    expect(undated.occurrenceDateTime).toBeUndefined();
    expect(undated.occurrenceString).toBe('unknown');
    // no HL7 Immunization Origin code means "unspecified": NIP001 only
    expect(undated.reportOrigin).toEqual({
      coding: [
        {
          system: IMMUNIZATION_INFORMATION_SOURCE_SYSTEM,
          code: '01',
          display: 'Historical information - source unspecified',
        },
      ],
      text: 'source unspecified',
    });

    const record = immunizationToRecord({ ...undated, id: 'imm-2' });
    expect(record).toMatchObject({
      external: true,
      dateUnknown: true,
      dateGiven: undefined,
      source: 'unspecified',
      sourceCode: '01',
    });
    expect(immunizationToRecord({ ...dated, id: 'imm-3' })).toMatchObject({
      external: true,
      vaccineName: 'DTaP',
      cvx: '20',
      dateGiven: '2026-03-02',
      place: 'Mercy Pediatrics',
      source: 'written-record',
      sourceCode: '03',
      encounterId: 'enc-1',
    });
    // NIP001 is CDC code system 2.16.840.1.114222.4.5.293 (PHIN VADS value set 2.16.840.1.114222.4.11.7450)
    expect(IMMUNIZATION_INFORMATION_SOURCE_SYSTEM).toBe('urn:oid:2.16.840.1.114222.4.5.293');
    // a dose saved under the wrong OID used before still reads its source
    const legacy = {
      ...dated,
      id: 'imm-4',
      reportOrigin: { coding: [{ system: 'urn:oid:2.16.840.1.114222.4.5.274', code: '03' }] },
    };
    expect(immunizationToRecord(legacy)).toMatchObject({ source: 'written-record', sourceCode: '03' });
  });

  it('keeps the lot and the manufacturer, by name and MVX code, when the record has them', () => {
    const dose = externalDose('imm-5', {
      vaccine: { name: 'MMR' },
      lot: 'X1234',
      manufacturer: 'Merck and Co., Inc.',
      mvx: 'MSD',
    });
    expect(dose.lotNumber).toBe('X1234');
    expect(dose.manufacturer).toEqual({
      display: 'Merck and Co., Inc.',
      identifier: { system: MVX_CODE_SYSTEM_URL, value: 'MSD' },
    });
    expect(immunizationToRecord(dose)).toMatchObject({ lot: 'X1234', manufacturer: 'Merck and Co., Inc.', mvx: 'MSD' });
  });

  it('has no order, no stock and no billing: nothing but the Immunization is written', async () => {
    const create = vi.fn(async (resource: Immunization) => ({ ...resource, id: 'imm-new' }));
    const get = vi.fn(async () => ({ resourceType: 'Encounter', id: 'enc-1', subject: patient }));
    const oystehr = { fhir: { create, get, transaction: vi.fn(), update: vi.fn(), patch: vi.fn() } };

    const response = await recordExternalImmunization(
      oystehr as unknown as Oystehr,
      { encounterId: 'enc-1', vaccine: { id: '03', name: 'MMR' }, cvx: '03' },
      nurse
    );

    expect(response).toEqual({ immunizationId: 'imm-new' });
    expect(get).toHaveBeenCalledWith({ resourceType: 'Encounter', id: 'enc-1' });
    expect(create).toHaveBeenCalledTimes(1);
    // the patient is the visit's, not something the screen sends
    expect(create.mock.calls[0][0]).toMatchObject({
      resourceType: 'Immunization',
      primarySource: false,
      patient,
      encounter: { reference: 'Encounter/enc-1' },
      vaccineCode: { coding: [{ system: CVX_CODE_SYSTEM_URL, code: '03' }], text: 'MMR' },
    });
    expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
    expect(oystehr.fhir.update).not.toHaveBeenCalled();
    expect(oystehr.fhir.patch).not.toHaveBeenCalled();
  });
});

describe('the patient history', () => {
  it('lists doses newest first with undated last, and leaves out removed ones', () => {
    const external = externalDose('external', { vaccine: { name: 'MMR' }, dateGiven: '2026-11-11' });
    const undated = externalDose('undated', { vaccine: { name: 'Hep B' } });
    const removed = removeExternalImmunization(
      externalDose('removed', { vaccine: { name: 'Hib' }, dateGiven: '2026-01-05' }),
      'maya',
      nurse,
      NOW
    );

    const response = buildPatientImmunizationsResponse([undated, removed, doseGivenHere, external]);

    expect(response.immunizations.map((record) => record.id)).toEqual(['external', 'given', 'undated']);
    expect(response.immunizations.map((record) => record.external)).toEqual([true, false, true]);
  });

  it('reads every Immunization of the patient and of no one else', async () => {
    const search = vi.fn(async (_request: { resourceType: string; params: unknown[] }) => ({
      resourceType: 'Bundle',
      total: 1,
      entry: [{ resource: externalDose('external', { vaccine: { name: 'MMR' } }), search: { mode: 'match' } }],
      unbundle: () => [externalDose('external', { vaccine: { name: 'MMR' } })],
    }));

    const response = await getPatientImmunizations({ fhir: { search } } as unknown as Oystehr, { patientId: 'maya' });

    expect(search.mock.calls[0][0]).toMatchObject({
      resourceType: 'Immunization',
      params: expect.arrayContaining([{ name: 'patient', value: 'Patient/maya' }]),
    });
    expect(response.immunizations.map((record) => record.id)).toEqual(['external']);
  });
});

describe('removing an external dose', () => {
  const dose = externalDose('imm-1', { vaccine: { name: 'DTaP' }, dateGiven: '2026-03-02' });

  it('keeps the record, entered in error, with who removed it and when', () => {
    const removed = removeExternalImmunization(dose, 'maya', nurse, NOW);

    expect(removed).toEqual({
      ...dose,
      status: 'entered-in-error',
      note: [{ text: EXTERNAL_IMMUNIZATION_REMOVED_NOTE, authorReference: nurse, time: NOW.toISO() }],
    });
    expect(isExternalImmunization(dose)).toBe(true);
    expect(isExternalImmunization(removed)).toBe(false);
  });

  it("does not remove another patient's dose, and says no more than that it was not found", () => {
    expect(() => removeExternalImmunization(dose, 'someone-else', nurse, NOW)).toThrow(
      expect.objectContaining({ code: APIErrorCode.FHIR_RESOURCE_NOT_FOUND })
    );
  });

  it('does not remove a dose given here, a dose already removed, or a record that is not a dose', () => {
    for (const record of [
      doseGivenHere,
      removeExternalImmunization(dose, 'maya', nurse, NOW),
      // an external dose linked to an administration cannot exist; if one did, it would follow its order
      { ...dose, identifier: [{ system: IMMUNIZATION_ADMINISTRATION_IDENTIFIER_SYSTEM, value: 'order-1' }] },
      { ...dose, status: 'not-done' as const },
    ]) {
      expect(() => removeExternalImmunization(record, 'maya', nurse, NOW)).toThrow(
        expect.objectContaining({
          code: APIErrorCode.INVALID_INPUT,
          message: expect.stringContaining('not an externally administered immunization'),
        })
      );
    }
  });

  it('the endpoint reads the record, checks it and writes it back entered in error', async () => {
    const get = vi.fn(async () => dose);
    const update = vi.fn(async (resource: Immunization) => resource);
    const oystehr = { fhir: { get, update, delete: vi.fn() } };

    const response = await deleteExternalImmunization(
      oystehr as unknown as Oystehr,
      { immunizationId: 'imm-1', patientId: 'maya' },
      nurse
    );

    expect(response).toEqual({ immunizationId: 'imm-1' });
    expect(get).toHaveBeenCalledWith({ resourceType: 'Immunization', id: 'imm-1' });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toMatchObject({ id: 'imm-1', status: 'entered-in-error' });
    expect(oystehr.fhir.delete).not.toHaveBeenCalled();
  });

  it('the endpoint writes nothing when the record is not an external dose of this patient', async () => {
    const update = vi.fn();
    const forOther = { fhir: { get: vi.fn(async () => dose), update } };
    await expect(
      deleteExternalImmunization(
        forOther as unknown as Oystehr,
        { immunizationId: 'imm-1', patientId: 'someone-else' },
        nurse
      )
    ).rejects.toMatchObject({ code: APIErrorCode.FHIR_RESOURCE_NOT_FOUND });

    const givenHere = { fhir: { get: vi.fn(async () => doseGivenHere), update } };
    await expect(
      deleteExternalImmunization(givenHere as unknown as Oystehr, { immunizationId: 'given', patientId: 'maya' }, nurse)
    ).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT });
    expect(update).not.toHaveBeenCalled();
  });
});
