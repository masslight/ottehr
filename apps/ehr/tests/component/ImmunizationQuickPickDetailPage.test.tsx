import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ImmunizationQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { describe, expect, it, vi } from 'vitest';

vi.mock('src/features/visits/telemed/components/admin/admin.queries', () => ({
  useImmunizationQuickPicksQuery: vi.fn(),
}));

import { useImmunizationQuickPicksQuery } from 'src/features/visits/telemed/components/admin/admin.queries';
import ImmunizationQuickPickDetailPage from 'src/features/visits/telemed/components/admin/ImmunizationQuickPickDetailPage';

const SAVED_WITH_LOT_DETAILS: ImmunizationQuickPickData = {
  id: 'qp-tdap',
  name: 'Tdap adult',
  vaccine: { id: '115', name: 'Tdap' },
  dose: '0.5',
  units: 'ml',
  route: '78421000',
  location: { code: '368208006', name: 'Left Deltoid' },
  instructions: 'After consent',
  cvx: '115',
  cptCodes: [{ code: '90715', display: 'Tdap' }],
  manufacturer: 'GlaxoSmithKline',
  mvx: 'SKB',
  ndc: '58160-0842-11',
  lot: 'L-42',
  expDate: '2027-01-31',
};

describe('Immunization quick pick detail page', () => {
  it('shows what a quick pick fills, and none of the lot details older quick picks were saved with', () => {
    vi.mocked(useImmunizationQuickPicksQuery).mockReturnValue({
      data: [SAVED_WITH_LOT_DETAILS],
      isLoading: false,
    } as any);

    render(
      <MemoryRouter initialEntries={['/admin/quick-picks/immunizations/qp-tdap']}>
        <Routes>
          <Route path="/admin/quick-picks/immunizations/:quickPickId" element={<ImmunizationQuickPickDetailPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { name: 'Tdap adult' })).toBeInTheDocument();
    for (const [label, value] of [
      ['Immunization', 'Tdap'],
      ['Dose', '0.5'],
      ['Units', 'ml'],
      ['Injection Site', 'Left Deltoid'],
      ['CVX', '115'],
      ['CPT', '90715 - Tdap'],
      ['Instructions', 'After consent'],
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
      expect(screen.getByText(value)).toBeInTheDocument();
    }
    for (const label of ['Manufacturer', 'MVX', 'NDC', 'Lot Number', 'Expiration Date']) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
    for (const value of ['GlaxoSmithKline', 'SKB', '58160-0842-11', 'L-42', '2027-01-31']) {
      expect(screen.queryByText(value)).not.toBeInTheDocument();
    }
  });
});
