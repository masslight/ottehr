import { defineStory } from '../../harness/story';
import { visitRoute } from './_fixtures';
import { medicationMocks, pendingOrder, quickPicks, renderCard, SOURCE } from './_medication';

export default defineStory({
  title: 'Save medication as Quick Pick (overwrite an existing one)',
  source: SOURCE,
  base: 'AppDialog',
  kind: 'confirm',
  where:
    'In-person visit → In-house Medications → order form → "Save as quick pick" (under the order sentences) → save under an existing name',
  ...visitRoute,
  mocks: medicationMocks(pendingOrder, ['Administrator', 'Provider']),
  render: () => renderCard(pendingOrder, 'order-edit'),
  play: async ({ user, screen, waitFor }) => {
    await user.click(
      await waitFor(() => screen.getByRole('button', { name: /^save as quick pick$/i }), { timeout: 15000 })
    );
    await waitFor(() => screen.getByText(/^add to quick picks$/i), { timeout: 10000 });
    const nameField = screen.getByRole('combobox', { name: 'Quick Pick Name' });
    await user.clear(nameField);
    await user.type(nameField, quickPicks[0].name);
    await user.click(screen.getByRole('button', { name: 'Save Quick Pick' }));
    await waitFor(() => screen.getByText(/^update existing quick pick\?$/i));
  },
  notes:
    'Variant of EditableMedicationCard.quickPick: saving under the name of an existing quick pick asks to replace it, stacked on the still-open "Add to quick picks" dialog.',
});
