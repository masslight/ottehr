import { ImmunizationOrderCreateEdit } from 'src/features/immunization/pages/ImmunizationOrderCreateEdit';
import { defineStory } from '../../harness/story';
import { immunizationMocks, mockImmunizationQuickPicks } from './immunization-mocks';

// The order form looks a quick pick's vaccine up by CVX code, so key the shared mock picks by theirs.
const quickPicksWithCvxVaccines = mockImmunizationQuickPicks.map((quickPick) => ({
  ...quickPick,
  vaccine: quickPick.vaccine && { ...quickPick.vaccine, id: quickPick.cvx ?? quickPick.vaccine.id },
}));

export default defineStory({
  title: 'Immunization order — save as quick pick',
  source: 'apps/ehr/src/features/visits/shared/components/QuickPickSaveDialogs.tsx',
  base: 'AppDialog',
  kind: 'form',
  where:
    'In-person chart → Immunization → Order Immunization → pick an immunization → "Save as quick pick" (Administrator only)',
  notes:
    'New-order page; a mocked quick pick is applied first so the dialog shows its real suggested name. Signed-in user mocked as Administrator; existing quick picks (mocked) are offered in the name field dropdown.',
  route: '/in-person/appt-1/immunization/order',
  routePath: '/in-person/:id/immunization/order',
  mocks: [
    { url: 'admin-get-quick-picks', response: { status: 200, output: { quickPicks: quickPicksWithCvxVaccines } } },
    ...immunizationMocks,
  ],
  render: () => <ImmunizationOrderCreateEdit />,
  play: async ({ user, screen }) => {
    // Pick a quick pick from the "immunization" blank's menu, then "Save as quick pick" (same on develop).
    await user.click(await screen.findByTestId('order-vaccine-vaccine', {}, { timeout: 10000 }));
    await user.click(await screen.findByRole('option', { name: /Tdap 0\.5 mL IM/ }));
    await user.click(await screen.findByRole('button', { name: /^save as quick pick$/i }));
    await screen.findByText(/^add to quick picks$/i);
  },
});
