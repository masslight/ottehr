import { RadiologyExternalOrderDetailsPage } from 'src/features/radiology/pages/RadiologyExternalOrderDetails';
import { RadiologyOrderStatus } from 'utils/lib/types/api/radiology';
import { defineStory } from '../../harness/story';
import { mockRadiologyOrder, radiologyOrderListMock } from './radiology-mocks';
import { appointmentMocks, userMocks } from './shared-mocks';

export default defineStory({
  title: 'External radiology order — delete uploaded result',
  source: 'apps/ehr/src/features/radiology/pages/RadiologyExternalOrderDetails.tsx',
  base: 'AppDialog',
  kind: 'destructive-confirm',
  where: 'In-person chart → Radiology → external order details → Results → trash icon on an uploaded result',
  notes: 'Page rendered with a mocked external order and one mocked uploaded result file.',
  route: '/in-person/appt-1/radiology/sr-1/external-order-details',
  routePath: '/in-person/:id/radiology/:serviceRequestID/external-order-details',
  mocks: [
    ...userMocks,
    ...appointmentMocks,
    radiologyOrderListMock({
      ...mockRadiologyOrder,
      external: true,
      status: RadiologyOrderStatus.reviewed,
      externalResultReviewed: true,
      studyName: 'Chest PA/Lateral',
    }),
    {
      url: 'radiology-list-results',
      response: {
        status: 200,
        output: {
          results: [
            {
              documentReferenceId: 'docref-1',
              title: 'chest-xray-report-2026-11-11.pdf',
              url: 'https://mock.invalid/z3/results/chest-xray-report.pdf',
            },
          ],
        },
      },
    },
  ],
  render: () => <RadiologyExternalOrderDetailsPage />,
  play: async ({ user, screen }) => {
    await screen.findByRole('button', { name: 'delete result' }, { timeout: 10000 });
    // The page fetches the order list twice on load and unmounts its content while loading; let that settle
    // so the dialog is not torn down right after opening.
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await user.click(await screen.findByRole('button', { name: 'delete result' }, { timeout: 10000 }));
    // Develop's title is not a heading, so wait on its text (case-sensitive, so the "Delete Result" button doesn't match).
    await screen.findByText('Delete result');
  },
});
