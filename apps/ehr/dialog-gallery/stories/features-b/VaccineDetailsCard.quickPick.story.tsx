import { VaccineDetailsCard } from 'src/features/immunization/components/VaccineDetailsCard';
import { defineStory } from '../../harness/story';
import { immunizationMocks, mockImmunizationOrder } from './immunization-mocks';

export default defineStory({
  title: 'Immunization administration — save as quick pick',
  source: 'apps/ehr/src/features/visits/shared/components/QuickPickSaveDialogs.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'In-person chart → Immunization → Vaccine details → "Save as quick pick" (Administrator only)',
  notes:
    'Signed-in user mocked as Administrator; the suggested name is built by the real hook from the mocked order; existing quick picks (mocked) are offered in the name field dropdown.',
  route: '/in-person/appt-1/immunization/vaccine-details',
  routePath: '/in-person/:id/immunization/vaccine-details',
  mocks: immunizationMocks,
  render: () => <VaccineDetailsCard order={mockImmunizationOrder} />,
  play: async ({ user, screen }) => {
    // Vaccine details now shows a "Save as quick pick" button under the order sentences (same on develop).
    await user.click(await screen.findByRole('button', { name: /^save as quick pick$/i }, { timeout: 10000 }));
    await screen.findByText(/^add to quick picks$/i);
  },
});
