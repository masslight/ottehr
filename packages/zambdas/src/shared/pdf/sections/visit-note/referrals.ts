import { REFERRAL_ASK_LABELS, REFERRAL_URGENCY_LABELS } from 'utils/lib/types/api/referrals/referrals.types';
import { EncounterReferral } from '../../../referrals/load-encounter-referrals';
import { DataComposer } from '../../pdf-common';
import { ReferralsData } from '../../types';

export const composeReferrals: DataComposer<{ referrals?: EncounterReferral[] }, ReferralsData> = ({ referrals }) => ({
  referrals: (referrals ?? []).map((referral) => ({
    title: referral.specialty,
    lines: [
      `Recipient: ${referral.recipient?.name || 'patient to choose'}`,
      `Reason: ${referral.reason}`,
      `Urgency: ${REFERRAL_URGENCY_LABELS[referral.urgency]}`,
      `Asked: ${REFERRAL_ASK_LABELS[referral.whatIsAsked]}`,
    ],
  })),
});
