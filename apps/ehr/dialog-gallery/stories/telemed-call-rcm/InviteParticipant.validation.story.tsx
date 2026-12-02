import InviteParticipant from 'src/features/visits/telemed/components/appointment/InviteParticipant';
import { defineStory } from '../../harness/story';

export default defineStory({
  title: 'Invite participant to video call — validation',
  source: 'apps/ehr/src/features/visits/telemed/components/appointment/InviteParticipant.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Virtual visit → footer → "Invite participant"',
  notes: 'Validation state: primary clicked with required input missing.',
  route: '/in-person/appt-1',
  routePath: '/in-person/:id',
  render: () => <InviteParticipant modalOpen onClose={() => undefined} />,
  play: async ({ user, screen }) => {
    await user.click(await screen.findByRole('button', { name: 'Send Invite' }));
    await screen.findByText('First name is required');
  },
});
