import ReceiveShipmentDialog from 'src/features/admin/inventory/ReceiveShipmentDialog';
import { ReceiveMedicationShipmentResponse } from 'utils/lib/types/api/config/in-house-medications';
import { defineStory } from '../../harness/story';
import { fillReceiveForm, inventory, lastReceivedLot, locations, lot, medication, ndcMatch } from './_inventory';

const conflict: ReceiveMedicationShipmentResponse = {
  expirationConflict: { lotId: lot.id, expirationDate: lot.expirationDate, onHand: lot.onHand, unit: lot.unit },
};

export default defineStory({
  title: 'Receive shipment: lot already exists with another expiration',
  source: 'apps/ehr/src/features/admin/inventory/ReceiveShipmentDialog.tsx',
  base: 'AppDialog',
  kind: 'picker',
  where: 'Receive Shipment → a lot number already on hand with a different expiration date → Receive',
  mocks: [
    { url: 'get-medication-inventory', response: { status: 200, output: lastReceivedLot } },
    { url: 'lookup-ndc', response: { status: 200, output: ndcMatch } },
    { url: 'receive-medication-shipment', response: { status: 200, output: conflict } },
  ],
  render: () => (
    <ReceiveShipmentDialog
      open
      onClose={() => undefined}
      medication={medication}
      inventory={inventory}
      locations={locations}
    />
  ),
  play: async ({ user, screen }) => {
    await screen.findByTestId('receive-shipment-dialog');
    await screen.findByText('Matches this medication', undefined, { timeout: 8000 });
    await fillReceiveForm({ user, screen });
    await user.click(await screen.findByTestId('receive-shipment-receive-button'));
    await screen.findByRole('button', { name: 'Add as a Separate Lot' }, { timeout: 8000 });
  },
  notes:
    'The receive zambda is mocked to answer with an expiration conflict for lot K7392B (on hand, expiring 08/31/2027) after 09/30/2027 was entered.',
});
