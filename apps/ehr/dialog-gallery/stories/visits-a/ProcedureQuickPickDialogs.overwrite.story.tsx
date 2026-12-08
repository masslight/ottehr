import { QuickPickSaveDialogs } from 'src/features/visits/shared/components/QuickPickSaveDialogs';
import { defineStory } from '../../harness/story';

export default defineStory({
  title: 'Update existing procedure quick pick?',
  source: 'apps/ehr/src/features/visits/shared/components/QuickPickSaveDialogs.tsx',
  base: 'AppDialog',
  kind: 'confirm',
  where: 'In-person visit → Procedure form → Add to Quick Picks → Save with a name that already exists',
  render: () => (
    <QuickPickSaveDialogs
      open
      name="Splint application"
      onNameChange={() => undefined}
      existingQuickPicks={[
        { id: 'qp-1', name: 'Splint application' },
        { id: 'qp-2', name: 'I&D abscess' },
      ]}
      saving={false}
      onClose={() => undefined}
      onSave={() => undefined}
      entityLabel="procedure"
    />
  ),
  play: async ({ user, screen }) => {
    await user.click(screen.getByRole('button', { name: 'Save Quick Pick' }));
  },
  notes: 'Stacked on top of the still-open "Add to quick picks" dialog, as in the product.',
});
