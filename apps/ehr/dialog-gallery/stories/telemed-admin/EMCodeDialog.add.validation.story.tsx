import EMCodeDialog from 'src/features/visits/telemed/components/admin/EMCodeDialog';
import { defineStory } from '../../harness/story';

export default defineStory({
  title: 'Add E&M code — validation',
  source: 'apps/ehr/src/features/visits/telemed/components/admin/EMCodeDialog.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Admin → E&M Codes → Add',
  notes: 'Validation state: primary clicked with required input missing.',
  render: () => <EMCodeDialog open onClose={() => undefined} />,
  play: async ({ user, screen }) => {
    await user.click(await screen.findByRole('button', { name: 'Save' }));
    await screen.findByText('Code is required');
  },
});
