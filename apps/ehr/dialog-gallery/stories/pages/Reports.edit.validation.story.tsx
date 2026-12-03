import Reports from 'src/pages/Reports';
import { defineStory } from '../../harness/story';
import { reportsMocks } from './_reports';

export default defineStory({
  title: 'Edit saved ad-hoc report — validation error',
  source: 'apps/ehr/src/pages/Reports.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Reports → Saved reports → edit (pencil) icon on a saved report tile → clear the name → Save',
  route: '/reports',
  mocks: reportsMocks,
  render: () => <Reports />,
  play: async ({ user, screen }) => {
    await user.click(await screen.findByRole('button', { name: 'Edit' }, { timeout: 10000 }));
    await screen.findByText('Edit report');
    await user.clear(screen.getByLabelText('Report name'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Report name is required');
  },
  notes: 'Validation state: primary clicked with required input missing.',
});
