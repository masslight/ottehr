import { ApplyTemplate } from 'src/features/visits/shared/components/templates/ApplyTemplate';
import { defineStory } from '../../harness/story';
import { templateListMock } from './_templates';
import { visitMocks, visitRoute } from './_visit';

export default defineStory({
  title: 'Save note as template (name missing)',
  source: 'apps/ehr/src/features/visits/shared/components/templates/ApplyTemplate.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Visit → template picker ("Select condition") → "+ Add or Update Template From Note" (admins only)',
  ...visitRoute,
  mocks: visitMocks({ roles: ['Provider', 'Administrator'], extra: [templateListMock] }),
  notes: 'Validation state: primary clicked with required input missing.',
  render: () => <ApplyTemplate />,
  play: async ({ user, screen }) => {
    const input = await screen.findByLabelText('Select condition');
    await screen.findByPlaceholderText('Search templates...', undefined, { timeout: 10000 });
    await user.click(input);
    await user.click(await screen.findByText('+ Add or Update Template From Note', undefined, { timeout: 10000 }));
    await screen.findByText('Save Note as Template');
    await user.click(await screen.findByRole('button', { name: 'Save' }));
    await screen.findByText('Template name is required');
  },
});
