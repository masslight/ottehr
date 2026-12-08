import { CompleteSupportChatTaskButton } from 'src/features/support-chat/components/CompleteSupportChatTaskButton';
import { defineStory } from '../../harness/story';
import { SOURCE, supportChatMocks, supportChatTask } from './_supportChat';

export default defineStory({
  title: 'Support chat — complete the request',
  source: SOURCE,
  base: 'MUI Dialog',
  kind: 'other',
  where: 'Tasks → a patient request task → Complete',
  mocks: supportChatMocks,
  render: () => <CompleteSupportChatTaskButton task={supportChatTask} />,
  play: async ({ user, screen }) => {
    await user.click(await screen.findByRole('button', { name: 'Complete' }));
    await screen.findByRole('dialog');
    await screen.findByText(/albuterol inhaler/, undefined, { timeout: 8000 });
  },
  notes:
    'Kept as is: the same chat window, deliberately not migrated to AppDialog (same component on both sides), in completing mode (optional closing message to the patient). Conversation is mocked.',
});
