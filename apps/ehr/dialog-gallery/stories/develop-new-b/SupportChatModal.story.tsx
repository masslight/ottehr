import { SupportChatTaskButton } from 'src/features/support-chat/components/SupportChatTaskButton';
import { defineStory } from '../../harness/story';
import { SOURCE, supportChatMocks, supportChatTask } from './_supportChat';

export default defineStory({
  title: 'Support chat',
  source: SOURCE,
  base: 'MUI Dialog',
  kind: 'other',
  where: 'Tasks → a patient request task → chat icon',
  mocks: supportChatMocks,
  render: () => <SupportChatTaskButton task={supportChatTask} />,
  play: async ({ user, screen }) => {
    await user.click(await screen.findByRole('button', { name: /chat icon/ }));
    await screen.findByRole('dialog');
    await screen.findByText(/albuterol inhaler/, undefined, { timeout: 8000 });
  },
  notes:
    'Kept as is: a chat window, deliberately not migrated to AppDialog (same component on both sides). Opened from the real chat icon button; the conversation (get-support-chat) is mocked.',
});
