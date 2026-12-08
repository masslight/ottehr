import { ReactElement, useEffect } from 'react';
import { useSendDocuments } from 'src/features/send-documents/hooks/useSendDocuments';
import { PacketVisitOption } from 'src/features/send-documents/model/types';
import { SendDocumentsDialog } from 'src/features/send-documents/ui/SendDocumentsDialog';
import { defineStory } from '../../harness/story';
import { addressBookMocks } from './_addressBook';

const patientId = '4f0c2f5e-8d0a-4f3b-9a56-0d6c1f7f2a11';

const visits: PacketVisitOption[] = [
  { appointmentId: '7c3b1c0e-52f6-4a0b-9d5e-2f4b8a6d9e10', label: '10/14/2026 · In-person · Sore throat' },
  { appointmentId: '1a9d4f27-3c1b-4e75-8a40-6b2f0c9e5d21', label: '08/02/2026 · In-person · Ankle sprain' },
  { appointmentId: '9e2b7a63-0f4d-4c18-b7d2-3a5e8f1c6b32', label: '03/19/2026 · Telemed · Seasonal allergies' },
];

// Same wiring as PatientPage: a multi-visit source has no document preview, and the user picks the visits.
const Host = (): ReactElement => {
  const controller = useSendDocuments({
    type: 'visits',
    patientId,
    appointmentIds: visits.map((visit) => visit.appointmentId),
  });
  const { open } = controller;
  useEffect(() => open(), [open]);
  return <SendDocumentsDialog controller={controller} title="Send patient docs" visits={visits} />;
};

export default defineStory({
  title: 'Send documents (patient docs, validation error)',
  source: 'apps/ehr/src/features/send-documents/ui/SendDocumentsDialog.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Patient page → "Send Patient Docs"',
  mocks: [...addressBookMocks],
  render: () => <Host />,
  play: async ({ user, screen }) => {
    await screen.findByText('Recipient Information', undefined, { timeout: 8000 });
    await user.click(await screen.findByRole('button', { name: 'Send Documents' }));
    await screen.findByText('This field is required');
  },
  notes: 'Validation state: primary clicked with required input missing.',
});
