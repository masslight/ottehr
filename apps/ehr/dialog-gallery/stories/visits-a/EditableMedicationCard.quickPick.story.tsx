import { defineStory } from '../../harness/story';
import { visitRoute } from './_fixtures';
import { medicationMocks, pendingOrder, renderCard, SOURCE } from './_medication';

export default defineStory({
  title: 'Save medication as Quick Pick',
  source: SOURCE,
  base: 'AppDialog',
  kind: 'form',
  where:
    'In-person visit → In-house Medications → order form → "Save as quick pick" (under the order sentences) (admins only)',
  ...visitRoute,
  mocks: medicationMocks(pendingOrder, ['Administrator', 'Provider']),
  render: () => renderCard(pendingOrder, 'order-edit'),
  play: async ({ user, screen, waitFor }) => {
    await user.click(
      await waitFor(() => screen.getByRole('button', { name: /^save as quick pick$/i }), { timeout: 15000 })
    );
    await waitFor(() => screen.getByText(/^add to quick picks$/i), { timeout: 10000 });
  },
  notes: 'Signed-in user mocked as Administrator; three mocked existing quick picks; name is the auto-suggested one.',
});
