import { QuickPickSaveDialogs } from 'src/features/visits/shared/components/QuickPickSaveDialogs';
import { defineStory } from '../../harness/story';
import { existingQuickPicks } from './_dme';

export default defineStory({
  title: 'Replace existing DME quick pick?',
  source: 'apps/ehr/src/features/visits/shared/components/QuickPickSaveDialogs.tsx',
  base: 'AppDialog',
  kind: 'confirm',
  where: 'In-person visit → DME order form → "Add to quick picks" → save under a name that already exists',
  render: () => (
    <QuickPickSaveDialogs
      open
      name="Wrist splint"
      onNameChange={() => undefined}
      existingQuickPicks={existingQuickPicks}
      saving={false}
      onClose={() => undefined}
      onSave={() => undefined}
      entityLabel="DME order"
    />
  ),
  play: async ({ user, screen }) => {
    await user.click(await screen.findByRole('button', { name: 'Save Quick Pick' }));
    await screen.findByText(/^update existing quick pick\?$/i);
  },
  notes: 'Opens stacked on top of the "Add to quick picks" dialog, as in the product.',
});
