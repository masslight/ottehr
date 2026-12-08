import { ReactElement, useEffect } from 'react';
import { ReferralFaxDialog, useReferralFax } from 'src/features/referrals/useReferralFax';
import { GetDocumentPacketPreviewOutput } from 'utils/lib/types/api/document-packet.types';
import { defineStory } from '../../harness/story';
import { addressBookMocks } from '../features-a/_addressBook';
import { referral } from './_referrals';

const preview: GetDocumentPacketPreviewOutput = {
  documents: [
    { kind: 'referral-form', available: true, count: 1 },
    { kind: 'progress-note', available: true, count: 1 },
    { kind: 'radiology-results', available: true, count: 1 },
    { kind: 'earlier-visit-document', available: true, title: 'XR wrist 3 views.pdf' },
  ],
  recipient: {
    organization: 'Riverside Orthopedic Associates',
    faxNumber: '5185550188',
  },
  hasSavedPcp: false,
  senderFaxNumber: '+12125550100',
};

// Same wiring as ReferralsCard: the parent owns the fax controller and opens it for a saved referral.
const Host = (): ReactElement => {
  const { controller, sendFax } = useReferralFax();
  useEffect(() => sendFax(referral.id), []); // eslint-disable-line react-hooks/exhaustive-deps
  return <ReferralFaxDialog controller={controller} />;
};

export default defineStory({
  title: 'Send referral (fax the referral packet)',
  source: 'apps/ehr/src/features/referrals/useReferralFax.tsx',
  base: 'AppDialog',
  kind: 'form',
  where:
    'Visit → Plan → Referrals card → referral → "Fax"; also Patient → Referrals tab and the discharge summary section',
  mocks: [{ url: 'get-document-packet-preview', response: { status: 200, output: preview } }, ...addressBookMocks],
  render: () => <Host />,
  play: async ({ screen }) => {
    await screen.findByText('Recipient Information', undefined, { timeout: 8000 });
  },
  notes:
    'Driven by the real useReferralFax controller (opened programmatically, as the Fax button does); the packet preview zambda is mocked with the referral recipient prefilled.',
});
