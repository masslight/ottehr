import type { QueryClient } from '@tanstack/react-query';
import { SendFormDialog } from 'src/components/dialogs/SendFormDialog';
import type { PracticeManagedQuestionnaireDTO } from 'utils/lib/types/data/practice-managed-questionnaires/practice-managed-questionnaire.types';
import { defineStory } from '../../harness/story';

const practiceManagedQuestionnaires: PracticeManagedQuestionnaireDTO[] = [
  {
    id: 'q-1',
    title: 'Work Status Form',
    status: 'active',
    url: 'https://example.com/q/work-status',
    placement: 'visit-details',
    readOnly: false,
  },
  {
    id: 'q-2',
    title: 'School Excuse Note Request',
    status: 'active',
    url: 'https://example.com/q/school-note',
    placement: 'visit-details',
    readOnly: false,
  },
  {
    id: 'q-3',
    title: 'PHQ-9',
    status: 'active',
    url: 'https://example.com/q/phq-9',
    placement: 'screening',
    readOnly: false,
  },
];

export default defineStory({
  title: 'Add form (fill out now or send via SMS)',
  source: 'apps/ehr/src/components/dialogs/SendFormDialog.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Visit details page / patient forms card → "Add form"',
  notes: 'Validation state: primary clicked with required input missing.',
  mocks: [
    {
      url: 'practice-managed-questionnaire-list',
      response: { status: 200, output: { practiceManagedQuestionnaires } },
    },
  ],
  setup: ({ queryClient }: { queryClient: QueryClient }) => {
    queryClient.setQueryData(['practice-managed-questionnaire-list'], { practiceManagedQuestionnaires });
  },
  render: () => (
    <SendFormDialog
      open
      onClose={() => undefined}
      appointmentId="appt-1"
      placement="visit-details"
      onFillOut={() => undefined}
    />
  ),
  play: async ({ user, screen }) => {
    await user.click(await screen.findByRole('button', { name: 'Send via SMS' }));
    await screen.findByText('Select a form');
  },
});
