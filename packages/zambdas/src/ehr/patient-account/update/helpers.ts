import Oystehr, { FhirResourceReturnValue, User } from '@oystehr/sdk';
import { Patient, Questionnaire, QuestionnaireResponseItem } from 'fhir/r4b';
import { getCriticalUpdateTagOp, getStaffCriticalUpdateBy } from 'utils/lib/fhir/helpers';
import { patchFromFreshRead } from 'utils/lib/fhir/resourcePatch';
import { createMasterRecordPatchOperations } from '../../shared/harvest';

export const getPatientAccountPatchOperations = (
  items: QuestionnaireResponseItem[],
  questionnaire: Questionnaire,
  patient: Patient,
  user: User
): ReturnType<typeof createMasterRecordPatchOperations> => {
  const patchOps = createMasterRecordPatchOperations(
    {
      questionnaireResponseItems: items,
      sourceQuestionnaire: questionnaire,
      options: { filterByEnableWhen: true },
    },
    patient
  );
  const directOps = patchOps.patient.patchOpsForDirectUpdate;
  if (directOps.length > 0) {
    directOps.push(getCriticalUpdateTagOp(patient, getStaffCriticalUpdateBy(user)));
  }
  return patchOps;
};

export const patchPatientFromAccountItems = (
  oystehr: Oystehr,
  patientId: string,
  items: QuestionnaireResponseItem[],
  questionnaire: Questionnaire,
  user: User
): Promise<FhirResourceReturnValue<Patient>> =>
  patchFromFreshRead<Patient>(oystehr, 'Patient', patientId, (patient) => {
    const operations = getPatientAccountPatchOperations(items, questionnaire, patient, user).patient
      .patchOpsForDirectUpdate;
    console.log('Patient patch operations being attempted: ', JSON.stringify(operations, null, 2));
    return operations;
  });
