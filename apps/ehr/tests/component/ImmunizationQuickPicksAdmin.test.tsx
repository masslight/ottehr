import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ImmunizationQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('src/features/visits/telemed/components/admin/admin.queries', () => ({
  useImmunizationQuickPicksQuery: vi.fn(),
  useRenameImmunizationQuickPickMutation: vi.fn(),
  useRemoveImmunizationQuickPickMutation: vi.fn(),
}));

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));

const confirmDestructive = vi.hoisted(() => vi.fn());
vi.mock('src/components/dialogs/confirmDialog', () => ({ confirmDestructive }));

import {
  useImmunizationQuickPicksQuery,
  useRemoveImmunizationQuickPickMutation,
  useRenameImmunizationQuickPickMutation,
} from 'src/features/visits/telemed/components/admin/admin.queries';
import ImmunizationQuickPicksPage from 'src/features/visits/telemed/components/admin/ImmunizationQuickPicksPage';

const DTAP: ImmunizationQuickPickData = {
  id: 'qp-dtap',
  name: 'Dtap',
  vaccine: { id: 'vac-dtap', name: 'Diphtheria, Tetanus, Pertussis' },
  dose: '3',
  units: 'ml',
  cvx: '444',
};

const removeMutate = vi.fn();

const renderPage = (): void => {
  render(
    <MemoryRouter initialEntries={['/admin/quick-picks/immunization']}>
      <Routes>
        <Route path="/admin/quick-picks/immunization" element={<ImmunizationQuickPicksPage />} />
        <Route path="/admin/quick-picks/immunization/:quickPickId" element={<div>Quick pick detail</div>} />
      </Routes>
    </MemoryRouter>
  );
};

beforeEach(() => {
  vi.mocked(useImmunizationQuickPicksQuery).mockReturnValue({ data: [DTAP], isLoading: false } as any);
  vi.mocked(useRenameImmunizationQuickPickMutation).mockReturnValue({ mutate: vi.fn(), isPending: false } as any);
  vi.mocked(useRemoveImmunizationQuickPickMutation).mockReturnValue({ mutate: removeMutate, isPending: false } as any);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('Immunization quick picks admin', () => {
  it('confirms removal in a styled dialog instead of the browser confirm', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    renderPage();

    confirmDestructive.mockResolvedValue(false);
    fireEvent.click(screen.getByTitle('Remove'));
    await waitFor(() =>
      expect(confirmDestructive).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Remove quick pick?', body: expect.stringContaining('Dtap') })
      )
    );
    expect(removeMutate).not.toHaveBeenCalled();

    confirmDestructive.mockResolvedValue(true);
    fireEvent.click(screen.getByTitle('Remove'));
    await waitFor(() => expect(removeMutate).toHaveBeenCalledWith('qp-dtap', expect.any(Object)));
    expect(removeMutate).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.queryByText('Quick pick detail')).not.toBeInTheDocument();
  });
});
