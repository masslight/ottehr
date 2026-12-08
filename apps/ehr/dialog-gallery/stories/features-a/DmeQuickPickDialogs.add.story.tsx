import { QuickPickSaveDialogs } from 'src/features/visits/shared/components/QuickPickSaveDialogs';
import { defineStory } from '../../harness/story';
import { existingQuickPicks } from './_dme';

export default defineStory({
  title: 'Add DME order to quick picks',
  source: 'apps/ehr/src/features/visits/shared/components/QuickPickSaveDialogs.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'In-person visit → DME order form → "Add to quick picks"',
  render: () => (
    <QuickPickSaveDialogs
      open
      name="Wrist splint, left"
      onNameChange={() => undefined}
      existingQuickPicks={existingQuickPicks}
      saving={false}
      onClose={() => undefined}
      onSave={() => undefined}
      entityLabel="DME order"
    />
  ),
  notes: 'Rendered directly with a name already entered (the name state lives in the parent DmeOrderForm).',
});
