import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AdminHeaderSlotProvider } from '../../src/features/admin/AdminPageHeader';
import { ServiceCategoriesAdminPage } from '../../src/pages/ServiceCategoriesAdminPage';

vi.mock('../../src/api/api', async () => ({
  ...(await vi.importActual('../../src/api/api')),
  listServiceCategories: vi.fn().mockResolvedValue({ serviceCategories: [] }),
}));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {} }) }));

describe('Admin Services Cadence', () => {
  it('offers a 10-minute start interval for services booked on 10-minute rows', async () => {
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AdminHeaderSlotProvider value={slot}>
          <ServiceCategoriesAdminPage />
        </AdminHeaderSlotProvider>
      </QueryClientProvider>
    );
    await userEvent.click(within(slot).getByRole('button', { name: 'New Service' }));
    await userEvent.click(screen.getByText(/^Default \(/));
    const menu = await screen.findByRole('listbox');
    expect(
      within(menu)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(expect.arrayContaining(['10 min', '15 min', '30 min', '60 min']));
  });
});
