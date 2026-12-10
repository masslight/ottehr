import { Operation } from 'fast-json-patch';
import { Patient } from 'fhir/r4b';
import { getCriticalUpdateTagOp, getStaffCriticalUpdateBy } from 'utils/lib/fhir/helpers';
import { addOrReplaceOperation } from 'utils/lib/helpers/operations';
import { User } from 'utils/lib/types/api/user.types';

export type EditablePatientField = 'name' | 'birthDate' | 'gender' | 'address' | 'telecom' | 'contact';

const DEFAULT_FIELDS: EditablePatientField[] = ['name', 'birthDate', 'address', 'telecom', 'contact'];

export const getEditPatientInformationOperations = ({
  currentPatient,
  updatedPatientData,
  fieldsToUpdate,
  user,
}: {
  currentPatient: Patient;
  updatedPatientData: Patient;
  fieldsToUpdate?: EditablePatientField[];
  user: Pick<User, 'id' | 'email'>;
}): Operation[] => {
  const fields = [...new Set(fieldsToUpdate?.length ? fieldsToUpdate : DEFAULT_FIELDS)].filter(
    (field) => updatedPatientData[field] !== undefined
  );
  const fieldOperations = fields.map((field) =>
    addOrReplaceOperation(currentPatient[field], `/${field}`, updatedPatientData[field])
  );
  if (fieldOperations.length === 0) return fieldOperations;
  return [...fieldOperations, getCriticalUpdateTagOp(currentPatient, getStaffCriticalUpdateBy(user))];
};
