import { User } from '@oystehr/sdk';
import { applyPatch, deepClone } from 'fast-json-patch';
import { Patient, QuestionnaireResponseItem } from 'fhir/r4b';
import { CRITICAL_CHANGE_SYSTEM } from 'utils/lib/fhir/helpers';
import { PATIENT_RECORD_QUESTIONNAIRE } from 'utils/lib/ottehr-config/patient-record';
import { describe, expect, it } from 'vitest';
import { getPatientAccountPatchOperations } from '../../src/ehr/patient-account/update/helpers';

const USER = { id: 'user-1', email: 'editor@example.com' } as User;

const patient: Patient = {
  resourceType: 'Patient',
  id: 'patient-1',
  meta: { tag: [{ system: 'unrelated', code: 'kept' }] },
  name: [{ use: 'official', given: ['Jane'], family: 'Doe' }],
};

const nameSection = (first: string, last: string): QuestionnaireResponseItem[] => [
  {
    linkId: 'patient-info-section',
    item: [
      { linkId: 'patient-first-name', answer: [{ valueString: first }] },
      { linkId: 'patient-last-name', answer: [{ valueString: last }] },
    ],
  },
];

const operationsFor = (items: QuestionnaireResponseItem[]): ReturnType<typeof getPatientAccountPatchOperations> =>
  getPatientAccountPatchOperations(items, PATIENT_RECORD_QUESTIONNAIRE(), patient, USER);

describe('getPatientAccountPatchOperations', () => {
  it('tags a Patient name change with the staff editor', () => {
    const ops = operationsFor(nameSection('Janet', 'Doe')).patient.patchOpsForDirectUpdate;
    const updated = applyPatch(deepClone(patient), ops).newDocument as Patient;

    expect(updated.name?.[0]).toMatchObject({ given: ['Janet'], family: 'Doe' });
    expect(updated.meta?.tag?.[0]).toEqual({ system: 'unrelated', code: 'kept' });
    expect(updated.meta?.tag?.find((tag) => tag.system === CRITICAL_CHANGE_SYSTEM)).toMatchObject({
      display: 'Staff editor@example.com',
      code: 'user-1',
    });
  });
});
