import { FC } from 'react';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { dataTestIds } from 'src/constants/data-test-ids';
import { AddVisitPatientInfo } from 'src/pages/AddPatient';
import { getFullNameFromPatientInfo, PatientCandidateRadioGroup } from './PatientCandidateRadioGroup';

interface AddVisitPatientSearchDialogProps {
  openSearchResults: boolean;
  setOpenSearchResults: (open: boolean) => void;
  selectedPatient: AddVisitPatientInfo | undefined;
  setSelectedPatient: (patient: AddVisitPatientInfo | undefined) => void;
  patients: AddVisitPatientInfo[];
  handleSelectExistingPatient: () => void;
  handleManuallyEnterPatientDetails: () => void;
}
export const AddVisitPatientSearchDialog: FC<AddVisitPatientSearchDialogProps> = ({
  openSearchResults,
  setOpenSearchResults,
  selectedPatient,
  setSelectedPatient,
  patients,
  handleSelectExistingPatient,
  handleManuallyEnterPatientDetails,
}) => {
  return (
    <AppDialog
      variant="form"
      size="m"
      open={openSearchResults}
      onClose={() => {
        setSelectedPatient(undefined);
        setOpenSearchResults(false);
      }}
      title="Select patient"
      actions={
        selectedPatient
          ? [
              {
                label: `Prefill for ${getFullNameFromPatientInfo(selectedPatient)}`,
                onClick: handleSelectExistingPatient,
                'data-testid': dataTestIds.addPatientPage.prefillForButton,
              },
            ]
          : undefined
      }
      primary={{
        label: 'Patient Not Found - Add Manually',
        onClick: handleManuallyEnterPatientDetails,
        'data-testid': dataTestIds.addPatientPage.patientNotFoundButton,
      }}
    >
      <PatientCandidateRadioGroup
        patients={patients}
        value={selectedPatient?.id ?? ''}
        onChange={(id) => setSelectedPatient(patients.find((p) => p.id === id))}
      />
    </AppDialog>
  );
};
