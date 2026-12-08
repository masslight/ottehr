import CountLotDialog from 'src/features/admin/inventory/CountLotDialog';
import { defineStory } from '../../harness/story';
import { drug, locations, lot } from './_inventory';

export default defineStory({
  title: 'Count a lot (record a shelf count)',
  source: 'apps/ehr/src/features/admin/inventory/CountLotDialog.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Admin → Inventory → drug row → lot → "Count"',
  render: () => (
    <CountLotDialog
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
    await user.type(await screen.findByLabelText(/on the Shelf/), '16');
    await screen.findByText(/Count adjustment/);
  },
  notes:
    'Opened via its `open` prop; a count of 16 typed against 18 expected, so the dialog shows the difference it will record.',
});
