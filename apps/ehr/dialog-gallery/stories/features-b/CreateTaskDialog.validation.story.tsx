import { CreateTaskDialog } from 'src/features/tasks/components/CreateTaskDialog';
import { defineStory } from '../../harness/story';
import { userMocks } from './shared-mocks';

export default defineStory({
  title: 'New task (validation errors)',
  source: 'apps/ehr/src/features/tasks/components/CreateTaskDialog.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Tasks board → "New Task" (also from the chart header and patient page)',
  notes: 'Validation state: primary clicked with required input missing.',
  route: '/tasks',
  mocks: userMocks,
  render: () => <CreateTaskDialog open handleClose={() => undefined} />,
  play: async ({ user, screen }) => {
    await user.click(await screen.findByRole('button', { name: 'Create New Task' }));
    await screen.findAllByText('This field is required');
  },
});
