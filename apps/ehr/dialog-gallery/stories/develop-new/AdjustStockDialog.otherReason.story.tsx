import AdjustStockDialog from 'src/features/admin/inventory/AdjustStockDialog';
import { defineStory } from '../../harness/story';
import { drug, locations, lot } from './_inventory';

export default defineStory({
  title: 'Adjust stock for a lot (reason "Other": what happened)',
  source: 'apps/ehr/src/features/admin/inventory/AdjustStockDialog.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Admin → Inventory → drug row → lot → "Adjust", Reason set to Other',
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
  play: async ({ user, screen }) => {
    await screen.findByRole('dialog');
    await user.type(await screen.findByLabelText(/Quantity/), '2');
    await user.click(await screen.findByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'Other' }));
    await screen.findByLabelText(/What Happened/);
  },
  notes: 'Quantity 2 typed and Reason "Other" picked, which adds the required "What Happened" field.',
});
