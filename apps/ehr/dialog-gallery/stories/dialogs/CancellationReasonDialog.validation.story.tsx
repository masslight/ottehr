import CancellationReasonDialog from 'src/components/dialogs/CancellationReasonDialog';
import { defineStory } from '../../harness/story';
import { appointment, encounter } from './_fixtures';

export default defineStory({
  title: "Cancel visit — patient's cancelation reason",
  source: 'apps/ehr/src/components/dialogs/CancellationReasonDialog.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Visit details page → "Cancel visit" button',
  notes: 'Validation state: primary clicked with required input missing.',
  render: () => (
    <CancellationReasonDialog
      open
      handleClose={() => undefined}
      refetchData={async () => undefined}
      getAndSetResources={async () => undefined}
      appointment={appointment}
      encounter={encounter}
    />
  ),
  play: async ({ user, screen }) => {
    await user.click(screen.getByRole('button', { name: 'Cancel Visit' }));
    await screen.findByText('Cancelation reason is required');
  },
});
