import { CloseReferralDialog } from 'src/features/referrals/CloseReferralDialog';
import { defineStory } from '../../harness/story';
import { referral } from './_referrals';

export default defineStory({
  title: 'Close a referral (reason and outcome)',
  source: 'apps/ehr/src/features/referrals/CloseReferralDialog.tsx',
  base: 'AppDialog',
  kind: 'destructive-confirm',
  where: 'Visit → Plan → Referrals card → saved referral → "Close"; also Patient → Referrals tab',
  render: () => <CloseReferralDialog referralId={referral.id} onClose={() => undefined} />,
  play: async ({ screen }) => {
    await screen.findByTestId('referral-close-dialog');
  },
  notes: 'Mounted directly (the form mounts it only while open); as first met, no reason picked yet.',
});
