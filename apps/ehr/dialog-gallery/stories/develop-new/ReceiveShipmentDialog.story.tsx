import ReceiveShipmentDialog from 'src/features/admin/inventory/ReceiveShipmentDialog';
import { defineStory } from '../../harness/story';
import { inventory, lastReceivedLot, locations, medication, ndcMatch } from './_inventory';

export default defineStory({
  title: 'Receive a shipment into inventory',
  source: 'apps/ehr/src/features/admin/inventory/ReceiveShipmentDialog.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Admin → Inventory → "Receive Shipment"; also Admin → In-house medications → medication → "Receive Shipment"',
  mocks: [
    { url: 'get-medication-inventory', response: { status: 200, output: lastReceivedLot } },
    { url: 'lookup-ndc', response: { status: 200, output: ndcMatch } },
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
  play: async ({ screen }) => {
    await screen.findByTestId('receive-shipment-dialog');
    await screen.findByText('Matches this medication', undefined, { timeout: 8000 });
  },
  notes:
    'Opened via its `open` prop. NDC, manufacturer and vendor prefilled from a mocked last-received lot; the FDA NDC lookup is mocked as a match.',
});
