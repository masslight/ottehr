import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ImmunizationQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('src/features/visits/telemed/components/admin/admin.queries', () => ({
  useImmunizationQuickPicksQuery: vi.fn(),
}));

import { useImmunizationQuickPicksQuery } from 'src/features/visits/telemed/components/admin/admin.queries';
import ImmunizationQuickPickDetailPage from 'src/features/visits/telemed/components/admin/ImmunizationQuickPickDetailPage';

// A quick pick saved before quick picks stopped carrying the lot fields: the saved values stay, unused.
const TDAP: ImmunizationQuickPickData = {
  id: 'qp-tdap',
  name: 'Tdap adult',
  vaccine: { id: '115', name: 'Tdap' },
  dose: '0.5',
  units: 'ml',
  route: '78421000',
  location: { code: '368208006', name: 'Left arm' },
  instructions: 'After consent',
  cptCodes: [{ code: '90715', display: 'Tdap vaccine' }],
  manufacturer: 'GlaxoSmithKline',
  cvx: '115',
  mvx: 'SKB',
  ndc: '58160-0842-11',
  lot: 'QP-LOT',
  expDate: '2027-01-31',
};

const renderPage = (): void => {
  render(
    <MemoryRouter initialEntries={['/admin/quick-picks/immunizations/qp-tdap']}>
      <Routes>
        <Route path="/admin/quick-picks/immunizations/:quickPickId" element={<ImmunizationQuickPickDetailPage />} />
      </Routes>
    </MemoryRouter>
  );
};

describe('Immunization quick pick detail page', () => {
  beforeEach(() => {
    vi.mocked(useImmunizationQuickPicksQuery).mockReturnValue({ data: [TDAP], isLoading: false } as any);
  });

  it('shows what a quick pick fills: the order part, the CPT codes and the instructions', () => {
    renderPage();

    expect(screen.getByRole('heading', { name: 'Tdap adult' })).toBeInTheDocument();
    for (const label of ['Immunization', 'Dose', 'Units', 'Route', 'Injection Site', 'CPT', 'Instructions']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByText('Tdap')).toBeInTheDocument();
    expect(screen.getByText('Left arm')).toBeInTheDocument();
    expect(screen.getByText('90715 - Tdap vaccine')).toBeInTheDocument();
    expect(screen.getByText('After consent')).toBeInTheDocument();
  });

  it('has no Manufacturer, CVX, MVX, NDC, Lot Number or Expiration Date rows, even for a quick pick saved with them', () => {
    renderPage();

    for (const label of ['Manufacturer', 'CVX', 'MVX', 'NDC', 'Lot Number', 'Expiration Date']) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
    for (const value of ['GlaxoSmithKline', 'SKB', '58160-0842-11', 'QP-LOT', '2027-01-31']) {
      expect(screen.queryByText(value)).not.toBeInTheDocument();
    }
  });
});
