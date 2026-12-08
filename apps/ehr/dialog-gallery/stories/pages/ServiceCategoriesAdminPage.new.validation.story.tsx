import { defineStory } from '../../harness/story';
import { serviceCategoriesMocks, ServiceCategoriesPageWithHeaderSlot } from './_serviceCategories';

export default defineStory({
  title: 'New service (service category) — validation errors',
  source: 'apps/ehr/src/pages/ServiceCategoriesAdminPage.tsx',
  base: 'AppDialog',
  kind: 'form',
  where: 'Admin → Services → "New Service" button in the admin page header → Save with nothing filled in',
  route: '/admin/services',
  mocks: serviceCategoriesMocks,
  render: () => <ServiceCategoriesPageWithHeaderSlot />,
  play: async ({ user, screen }) => {
    await screen.findByText('Sports Physical', {}, { timeout: 10000 });
    await user.click(screen.getByRole('button', { name: 'New Service' }));
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Display name is required');
  },
  notes: 'Validation state: primary clicked with required input missing.',
});
