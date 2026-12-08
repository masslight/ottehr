import { defineStory } from '../../harness/story';
import { visitRoute } from './_fixtures';
import { clickCardButtonUntilDialog, medicationMocks, pendingOrder, renderCard, SOURCE } from './_medication';

const order = pendingOrder;

export default defineStory({
  title: 'Delete Medication (order form)',
  source: SOURCE,
  base: 'AppDialog',
  kind: 'destructive-confirm',
  where: 'In-person visit → In-house Medications → open a pending order (dispense form) → Delete Order',
  ...visitRoute,
  mocks: medicationMocks(order),
  render: () => renderCard(order, 'dispense'),
  play: async ({ screen, waitFor }) => {
    await clickCardButtonUntilDialog({ screen, waitFor }, 'Delete Order');
  },
});
