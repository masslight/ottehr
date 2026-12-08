import { defineStory } from '../../harness/story';
import { visitRoute } from './_fixtures';
import { clickCardButtonUntilDialog, medicationMocks, pendingOrder, renderCard, SOURCE } from './_medication';

const order = { ...pendingOrder, lotNumber: undefined, expDate: undefined };

export default defineStory({
  title: 'Missing Required Fields',
  source: SOURCE,
  base: 'AppDialog',
  kind: 'info',
  where:
    'In-person visit → In-house Medications → open a pending order (dispense form) → Administered with required fields empty',
  ...visitRoute,
  mocks: medicationMocks(order),
  render: () => renderCard(order, 'dispense'),
  play: async ({ screen, waitFor }) => {
    await clickCardButtonUntilDialog({ screen, waitFor }, 'Administered');
  },
  notes:
    'This dialog only exists as a validation result: the order is mocked without lot number / expiration date and Administered is clicked.',
});
