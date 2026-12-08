import { VaccineDetailsCard } from 'src/features/immunization/components/VaccineDetailsCard';
import { defineStory } from '../../harness/story';
import { immunizationMocks, mockImmunizationOrder } from './immunization-mocks';

export default defineStory({
  title: 'Immunization administration — update existing quick pick?',
  source: 'apps/ehr/src/features/visits/shared/components/QuickPickSaveDialogs.tsx',
  base: 'AppDialog',
  kind: 'confirm',
  where:
    'In-person chart → Immunization → Vaccine details → "Save as quick pick" → choose an existing quick pick → Save Quick Pick (Administrator only)',
  notes:
    'Signed-in user mocked as Administrator; an existing (mocked) quick pick is chosen in the name field and saved, so the replace confirmation opens stacked on the save dialog.',
  route: '/in-person/appt-1/immunization/vaccine-details',
  routePath: '/in-person/:id/immunization/vaccine-details',
  mocks: immunizationMocks,
  render: () => <VaccineDetailsCard order={mockImmunizationOrder} />,
  play: async ({ user, screen }) => {
    // Vaccine details now shows a "Save as quick pick" button under the order sentences (same on develop).
    await user.click(await screen.findByRole('button', { name: /^save as quick pick$/i }, { timeout: 10000 }));
    await screen.findByText(/^add to quick picks$/i);
    // Choose an existing quick pick in the name field and save, which asks before replacing it.
    const nameField = await screen.findByLabelText('Quick Pick Name');
    await user.clear(nameField);
    await user.type(nameField, 'Flu shot');
    await user.click(await screen.findByRole('option', { name: 'Flu shot 0.5 mL IM | lot: U7421AA' }));
    await user.click(screen.getByRole('button', { name: 'Save Quick Pick' }));
    await screen.findByText(/^update existing quick pick\?$/i);
  },
});
