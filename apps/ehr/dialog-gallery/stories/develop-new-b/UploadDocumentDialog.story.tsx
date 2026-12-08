import { UploadDocumentDialog } from 'src/features/visits/shared/components/patient/docs/UploadDocumentDialog';
import { defineStory } from '../../harness/story';
import { documentFolderMocks, INSURANCE_FOLDER_ID, PATIENT_ID } from './_documents';

export default defineStory({
  title: 'Upload document',
  source: 'apps/ehr/src/features/visits/shared/components/patient/docs/UploadDocumentDialog.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Patient → Documents → Upload (with a folder open), or the command palette → Upload document',
  mocks: documentFolderMocks,
  render: () => (
    <UploadDocumentDialog
      open
      mode="upload"
      onClose={() => undefined}
      patientId={PATIENT_ID}
      defaultFolderId={INSURANCE_FOLDER_ID}
    />
  ),
  play: async ({ screen }) => {
    await screen.findByRole('dialog');
    await screen.findByText('Insurance Cards', {}, { timeout: 10000 });
  },
  notes:
    "Opened via props as Patient → Documents opens it, with the folder that is open there (Insurance Cards) preselected; the patient's standard folder Lists are mocked FHIR resources.",
});
