import { User } from '@oystehr/sdk';
import { Patient, Questionnaire, QuestionnaireResponseItem } from 'fhir/r4b';
import { getCriticalUpdateTagOp, getStaffCriticalUpdateBy } from 'utils/lib/fhir/helpers';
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
