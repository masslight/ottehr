import { defineStory } from '../../harness/story';
import { practitionerRoleListMocks, renderPractitionerRoleList } from './_practitionerRoleList';

export default defineStory({
  title: 'Rename schedule — validation error',
  source: 'apps/ehr/src/components/schedule/PractitionerRoleList.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Admin → Employees → edit employee → Schedules → rename icon → clear the name → Save',
  mocks: practitionerRoleListMocks,
  render: renderPractitionerRoleList,
  play: async ({ user, screen }) => {
    await user.click(await screen.findByRole('button', { name: 'Rename schedule' }, { timeout: 10000 }));
    await user.clear(await screen.findByLabelText('Name'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Name is required');
  },
  notes: 'Validation state: primary clicked with required input missing.',
});
