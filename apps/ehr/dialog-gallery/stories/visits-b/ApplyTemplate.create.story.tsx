import { ApplyTemplate } from 'src/features/visits/shared/components/templates/ApplyTemplate';
import { defineStory } from '../../harness/story';
import { openTemplatePicker, templateListMock } from './_templates';
import { visitMocks, visitRoute } from './_visit';

export default defineStory({
  title: 'Save note as template',
  source: 'apps/ehr/src/features/visits/shared/components/templates/ApplyTemplate.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Visit → template picker ("Select condition") → "+ Add or Update Template From Note" (admins only)',
  ...visitRoute,
  mocks: visitMocks({ roles: ['Provider', 'Administrator'], extra: [templateListMock] }),
  notes:
    'Signed-in mock user has the Administrator role (the option is disabled otherwise). Name field starts empty, as in the product.',
  render: () => <ApplyTemplate />,
  play: async ({ user, screen, waitFor }) => {
    await openTemplatePicker({ user, screen, waitFor });
    await user.click(await screen.findByText('+ Add or Update Template From Note', undefined, { timeout: 10000 }));
    await screen.findByText(/^save note as template$/i);
  },
});
