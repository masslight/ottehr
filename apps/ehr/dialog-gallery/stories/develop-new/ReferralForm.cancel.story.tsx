import { ReferralForm } from 'src/features/referrals/ReferralForm';
import { defineStory } from '../../harness/story';
import { addressBookMocks } from '../features-a/_addressBook';
import { appointmentId, encounterId, packetPreview, patientId, referral } from './_referrals';

export default defineStory({
  title: 'Cancel a referral',
  source: 'apps/ehr/src/features/referrals/ReferralForm.tsx',
  base: 'AppDialog',
  kind: 'destructive-confirm',
  where: 'Visit → Plan → Referrals card → saved, unsent referral → "Cancel"',
  mocks: [
    { url: 'get-progress-note-config', response: { status: 200, output: {} } },
    { url: 'get-document-packet-preview', response: { status: 200, output: packetPreview } },
    ...addressBookMocks,
  ],
  render: () => (
    <ReferralForm patientId={patientId} encounterId={encounterId} appointmentId={appointmentId} referral={referral} />
  ),
  play: async ({ user, screen, waitFor }) => {
    await screen.findByText(/Created 11\/01\/2026/, undefined, { timeout: 8000 });
    // The form mounts once before the progress-note config query starts and again after it answers, so a
    // click can land on a button that is about to be replaced: click again until the prompt shows.
    // The prompt's body text is the same on both versions.
    const body = 'The referral is taken off the list and nothing is sent.';
    await waitFor(
      async () => {
        if (screen.queryByText(body)) return;
        await user.click(screen.getByTestId('referral-cancel-button'));
        await screen.findByText(body, undefined, { timeout: 1000 });
      },
      { timeout: 10000, interval: 200 }
    );
  },
  notes:
    'The real referral form for a saved, not-yet-sent referral; the prompt is opened from its own Cancel button. Develop renders it with ConfirmationDialog, this branch with confirmDestructive (ConfirmDialogHost).',
});
