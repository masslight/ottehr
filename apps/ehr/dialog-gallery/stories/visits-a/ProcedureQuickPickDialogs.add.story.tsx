import { QuickPickSaveDialogs } from 'src/features/visits/shared/components/QuickPickSaveDialogs';
import { defineStory } from '../../harness/story';

export default defineStory({
  title: 'Add procedure to quick picks',
  source: 'apps/ehr/src/features/visits/shared/components/QuickPickSaveDialogs.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'In-person visit → Procedure form → Quick picks → add current procedure (admin)',
  render: () => (
    <QuickPickSaveDialogs
      open
      name="Laceration repair - simple"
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
});
