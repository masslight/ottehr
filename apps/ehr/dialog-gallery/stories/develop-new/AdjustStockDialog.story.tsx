import AdjustStockDialog from 'src/features/admin/inventory/AdjustStockDialog';
import { defineStory } from '../../harness/story';
import { drug, locations, lot } from './_inventory';

export default defineStory({
  title: 'Adjust stock for a lot',
  source: 'apps/ehr/src/features/admin/inventory/AdjustStockDialog.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Admin → Inventory → drug row → lot → "Adjust"',
  render: () => (
    <AdjustStockDialog
      open
      onClose={() => undefined}
      onSaved={() => undefined}
      drug={drug}
      lot={lot}
      locationName={locations[0].name}
    />
  ),
  play: async ({ screen }) => {
    await screen.findByRole('dialog');
  },
  notes:
    'Opened via its `open` prop with a mock drug and lot; as first met (Remove selected, no quantity or reason yet).',
});
