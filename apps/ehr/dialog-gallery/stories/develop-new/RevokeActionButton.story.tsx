import { RevokeActionButton } from 'src/features/action-logs/RevokeActionButton';
import { ActionLogEntry } from 'utils/lib/types/api/action-logs.types';
import { defineStory } from '../../harness/story';

const log: ActionLogEntry = {
  attemptId: '2c4e6a8b-1d3f-4a5c-9e7b-0f2d4c6a8e10',
  channel: 'email',
  status: 'sent',
  recipientAddress: 'jcarter@example.com',
  recipientName: 'John Carter',
  patientName: 'John Carter',
  documentTitle: 'Visit note',
  canRetry: false,
  canRevoke: true,
};

export default defineStory({
  title: 'Revoke an emailed document link',
  source: 'apps/ehr/src/features/action-logs/RevokeActionButton.tsx',
  base: 'AppDialog',
  kind: 'destructive-confirm',
  where: 'Action logs → Email tab → sent row → "Revoke"',
  render: () => <RevokeActionButton log={log} onRevoked={() => undefined} />,
  play: async ({ user, screen }) => {
    await user.click(await screen.findByRole('button', { name: 'Revoke' }));
    await screen.findByRole('dialog');
  },
});
