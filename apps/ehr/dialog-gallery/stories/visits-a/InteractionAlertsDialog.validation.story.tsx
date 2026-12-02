import { InteractionAlertsDialog } from 'src/features/visits/in-person/components/medication-administration/InteractionAlertsDialog';
import { defineStory } from '../../harness/story';
import { interactions } from './InteractionAlertsDialog.story';

export default defineStory({
  title: 'Medication interaction alerts (override reasons missing)',
  source: 'apps/ehr/src/features/visits/in-person/components/medication-administration/InteractionAlertsDialog.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'In-person visit → In-house medication order → click the interactions warning',
  render: () => (
    <InteractionAlertsDialog
      medicationName="Ibuprofen 600 mg tablet"
      interactions={interactions}
      onCancel={() => undefined}
      onContinue={() => undefined}
    />
  ),
  play: async ({ user, screen }) => {
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    await screen.findAllByText('Override reason is required');
  },
  notes: 'Validation state: primary clicked with required input missing.',
});
