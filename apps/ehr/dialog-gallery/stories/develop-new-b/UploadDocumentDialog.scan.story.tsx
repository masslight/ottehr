import { UploadDocumentDialog } from 'src/features/visits/shared/components/patient/docs/UploadDocumentDialog';
import { defineStory } from '../../harness/story';
import { documentFolderMocks, INSURANCE_FOLDER_ID, PATIENT_ID } from './_documents';

export default defineStory({
  title: 'Scan document — choose folder',
  source: 'apps/ehr/src/features/visits/shared/components/patient/docs/UploadDocumentDialog.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Patient → Documents → Scan (with a folder open), or the command palette → Scan document',
  mocks: documentFolderMocks,
  render: () => (
    <UploadDocumentDialog
      open
      mode="scan"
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
    'Same dialog in scan mode: only the folder picker, before the scanner opens. The scanner window itself (ScannerModal, Dynamsoft SDK) is not part of this story.',
});
