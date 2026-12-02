import { VaccineDetailsCard } from 'src/features/immunization/components/VaccineDetailsCard';
import { defineStory } from '../../harness/story';
import { immunizationMocks, mockImmunizationOrder } from './immunization-mocks';

export default defineStory({
  title: 'Mark immunization order as not administered (validation error)',
  source: 'apps/ehr/src/features/immunization/components/AdministrationConfirmationDialog.tsx',
  base: 'AppDialog',
  kind: 'form',
  where:
    'In-person chart → Immunization → Vaccine details → "Not Administered" (same layout for "Partly Administered")',
  notes: 'Validation state: primary clicked with required input missing.',
  route: '/in-person/appt-1/immunization/vaccine-details',
  routePath: '/in-person/:id/immunization/vaccine-details',
  mocks: immunizationMocks,
  render: () => <VaccineDetailsCard order={mockImmunizationOrder} />,
  play: async ({ user, screen }) => {
    await screen.findByDisplayValue('U7421AA', undefined, { timeout: 10000 });
    await user.click(await screen.findByRole('button', { name: 'Not Administered' }));
    await screen.findByText('Order Not Administered');
    await user.click(await screen.findByRole('button', { name: 'Mark as Not Administered' }));
    await screen.findByText('This field is required');
  },
});
