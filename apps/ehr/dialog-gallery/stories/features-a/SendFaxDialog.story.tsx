import { ReactElement, useEffect } from 'react';
import { useSendDocuments } from 'src/features/send-documents/hooks/useSendDocuments';
import { SendDocumentsDialog } from 'src/features/send-documents/ui/SendDocumentsDialog';
import { GetDocumentPacketPreviewOutput } from 'utils/lib/types/api/document-packet.types';
import { defineStory } from '../../harness/story';
import { addressBookMocks } from './_addressBook';

const appointmentId = '7c3b1c0e-52f6-4a0b-9d5e-2f4b8a6d9e10';

const preview: GetDocumentPacketPreviewOutput = {
  documents: [
    { kind: 'progress-note', available: true, count: 1 },
    { kind: 'discharge-summary', available: true, count: 1 },
    { kind: 'lab-results', available: true, count: 2 },
    { kind: 'radiology-results', available: false },
    { kind: 'patient-education', available: false },
  ],
  pcp: {
    name: 'Maria Alvarez',
    credential: 'MD',
    organization: 'Riverside Family Medicine',
    faxNumber: '5185550144',
    phoneNumber: '5185550143',
  } as GetDocumentPacketPreviewOutput['pcp'],
  hasSavedPcp: true,
  senderFaxNumber: '+12125550100',
};

// Same wiring as the in-person visit Header: the real controller hook feeds the dialog.
const Host = (): ReactElement => {
  const controller = useSendDocuments({ type: 'visit', appointmentId });
  const { open } = controller;
  useEffect(() => open(), [open]);
  return <SendDocumentsDialog controller={controller} />;
};

export default defineStory({
  title: 'Send documents (visit documents)',
  source: 'apps/ehr/src/features/send-documents/ui/SendDocumentsDialog.tsx',
  base: 'AppDialog',
  kind: 'form',
  where:
    'In-person visit header → "Send Documents"; also patient page (Medical Record → "Send by Fax or Email") and patient documents ("Send document")',
  mocks: [{ url: 'get-document-packet-preview', response: { status: 200, output: preview } }, ...addressBookMocks],
  render: () => <Host />,
  play: async ({ screen }) => {
    await screen.findByText('Recipient Information', undefined, { timeout: 8000 });
  },
  notes:
    'Driven by the real useSendDocuments controller (opened programmatically instead of from the visit header button); preview zambda mocked with a PCP on file, so the first recipient is prefilled.',
});
