import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AdminSidebar } from '../../src/features/admin/AdminSidebar';
import { AdminPage } from '../../src/pages/AdminPage';

vi.mock('src/hooks/useEvolveUser', () => ({
  default: () => ({ hasRole: () => true }),
}));

vi.mock('src/rcm/state/invoice-config/invoice-config.queries', () => ({
  useOttehrBillingInvoicingInEhr: () => false,
}));

vi.mock('src/features/admin/inventory/InventoryAdminPage', () => ({
  default: () => null,
}));

describe('Inventory admin page title', () => {
  it('names the page Inventory in the sidebar, the page header and the browser tab', () => {
    render(
      <MemoryRouter initialEntries={['/admin/inventory']}>
        <Routes>
          <Route
            path="/admin/:adminTab"
            element={
              <AdminSidebar>
                <AdminPage />
              </AdminSidebar>
            }
          />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByRole('link', { name: 'Inventory' })).toHaveAttribute('href', '/admin/inventory');
    expect(screen.getByRole('heading', { level: 3, name: 'Inventory' })).toBeInTheDocument();
    expect(document.title).toBe(`Inventory | ${import.meta.env.VITE_APP_ORGANIZATION_NAME_LONG} EHR`);
    expect(screen.queryByText(/Medications Inventory/)).not.toBeInTheDocument();
  });
});
