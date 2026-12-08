import { defineStory } from '../../harness/story';
import { visitRoute } from '../visits-a/_fixtures';
import { medicationMocks, pendingOrder, renderCard, SOURCE } from '../visits-a/_medication';

// The order's lot expired before today (the date the dose is recorded as given).
const order = { ...pendingOrder, lotNumber: 'LOT-31907', expDate: '2026-10-31' };

export default defineStory({
  title: 'Expired lot — administer anyway?',
  source: SOURCE,
  base: 'AppDialog',
  kind: 'confirm',
  where:
    'In-person visit → In-house Medications → open a pending order (dispense form) → Administered, when the lot has expired',
  ...visitRoute,
  mocks: medicationMocks(order),
  render: () => renderCard(order, 'dispense'),
  play: async ({ user, screen, waitFor }) => {
    const findButton = (): HTMLElement => {
      const el = screen.getByRole('button', { name: 'Administered' });
      if ((el as HTMLButtonElement).disabled) throw new Error('button still disabled');
      return el;
    };
    await waitFor(findButton, { timeout: 15000 });
    // Same as the "Medication Administered" story: let the mocked visit settle, then look the button up again.
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await user.click(await waitFor(findButton, { timeout: 15000 }));
    await screen.findByRole('dialog');
    await screen.findByText('LOT-31907');
  },
  notes:
    'Pending order (shared visits-a medication fixtures) whose lot LOT-31907 expired on 2026-10-31; clicking Administered asks before recording it. Shown before the "Medication Administered" confirmation.',
});
