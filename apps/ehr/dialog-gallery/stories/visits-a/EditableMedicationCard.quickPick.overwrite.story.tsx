import { defineStory } from '../../harness/story';
import { visitRoute } from './_fixtures';
import { medicationMocks, pendingOrder, quickPicks, renderCard, SOURCE } from './_medication';

export default defineStory({
  title: 'Save medication as Quick Pick (overwrite an existing one)',
  source: SOURCE,
  base: 'AppDialog',
  kind: 'confirm',
  where:
    'In-person visit → In-house Medications → order form → Quick Picks → "+ Add or Update Quick Pick" → save under an existing name',
  ...visitRoute,
  mocks: medicationMocks(pendingOrder, ['Administrator', 'Provider']),
  render: () => renderCard(pendingOrder, 'order-edit'),
  play: async ({ user, screen, waitFor }) => {
    await user.click(await waitFor(() => screen.getByLabelText('Quick Picks'), { timeout: 15000 }));
    await user.click(await waitFor(() => screen.getByRole('menuitem', { name: /Add or Update Quick Pick/ })));
    await waitFor(() => screen.getByText('Add to quick picks'), { timeout: 10000 });
    const nameField = screen.getByRole('combobox', { name: 'Quick Pick Name' });
    await user.clear(nameField);
    await user.type(nameField, quickPicks[0].name);
    await user.click(screen.getByRole('button', { name: 'Save Quick Pick' }));
    await waitFor(() => screen.getByText('Update existing quick pick?'));
  },
  notes:
    'Variant of EditableMedicationCard.quickPick: saving under the name of an existing quick pick asks to replace it, stacked on the still-open "Add to quick picks" dialog.',
});
