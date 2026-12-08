import ReceiveShipmentDialog from 'src/features/admin/inventory/ReceiveShipmentDialog';
import { defineStory } from '../../harness/story';
import { fillReceiveForm, inventory, lastReceivedLot, locations, medication, ndcMismatch } from './_inventory';

export default defineStory({
  title: 'Receive shipment: confirm a different medication',
  source: 'apps/ehr/src/features/admin/inventory/ReceiveShipmentDialog.tsx',
  base: 'AppDialog',
  kind: 'destructive-confirm',
  where: 'Receive Shipment → NDC the FDA directory lists as another drug → Receive',
  mocks: [
    { url: 'get-medication-inventory', response: { status: 200, output: lastReceivedLot } },
    { url: 'lookup-ndc', response: { status: 200, output: ndcMismatch } },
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
    await screen.findByText(/Check the box before saving/, undefined, { timeout: 8000 });
    await fillReceiveForm({ user, screen });
    await user.click(await screen.findByTestId('receive-shipment-receive-button'));
    await screen.findByText(/The FDA NDC directory says/);
  },
  notes:
    'FDA NDC lookup mocked as a mismatch (the NDC is another drug); lot, expiration and quantity typed, then Receive clicked, which asks for confirmation.',
});
