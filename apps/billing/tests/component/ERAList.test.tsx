import { GridPaginationModel } from '@mui/x-data-grid-pro';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { EraListItem } from 'utils/lib/types/data/billing/billing.types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ERAList from '../../src/pages/ERAList';

const { searchBillingErasMock, tagBillingEraMock } = vi.hoisted(() => ({
  searchBillingErasMock: vi.fn(),
  tagBillingEraMock: vi.fn(),
}));

vi.mock('../../src/api/api', () => ({
  searchBillingEras: searchBillingErasMock,
  searchBillingTags: vi.fn().mockResolvedValue({
    tags: [
      { id: '', name: 'Hold', description: '', usage: 0, updatedAt: '', isSystemTag: true },
      { id: 't1', name: 'needs-review', description: '', usage: 0, updatedAt: '', isSystemTag: false },
      { id: 't2', name: 'deposited', description: '', usage: 0, updatedAt: '', isSystemTag: false },
    ],
  }),
  tagBillingEra: tagBillingEraMock,
  searchBillingPayers: vi.fn().mockResolvedValue({ payers: [] }),
  importEra: vi.fn(),
}));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {} }) }));
vi.mock('notistack', () => ({
  enqueueSnackbar: vi.fn(),
  SnackbarProvider: ({ children }: { children?: ReactNode }) => children ?? null,
}));

// DataGridPro doesn't lay out rows under jsdom; render every cell the way the grid would.
vi.mock('@mui/x-data-grid-pro', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@mui/x-data-grid-pro')>()),
  DataGridPro: ({
    rows = [],
    columns = [],
    paginationModel,
    onPaginationModelChange,
    onRowSelectionModelChange,
  }: {
    paginationModel: GridPaginationModel;
    onPaginationModelChange: (model: GridPaginationModel) => void;
    onRowSelectionModelChange?: (ids: string[]) => void;
    rows: Record<string, unknown>[];
    columns: {
      field: string;
      headerName?: string;
      renderCell?: (params: unknown) => ReactNode;
      valueFormatter?: (value: unknown) => ReactNode;
    }[];
  }) => (
    <div>
      <div data-testid="grid-headers">{columns.map((column) => column.headerName).join('|')}</div>
      <button onClick={() => onPaginationModelChange({ ...paginationModel, page: paginationModel.page + 1 })}>
        Next page
      </button>
      <button onClick={() => onRowSelectionModelChange?.(rows.map((row) => String(row.id)))}>Select all rows</button>
      {rows.map((row) => (
        <div key={String(row.id)} data-testid={`row-${row.id}`}>
          {columns.map((column) => (
            <span key={column.field}>
              {column.renderCell
                ? column.renderCell({ value: row[column.field], row })
                : column.valueFormatter
                ? column.valueFormatter(row[column.field])
                : (row[column.field] as ReactNode)}
            </span>
          ))}
        </div>
      ))}
    </div>
  ),
}));

const era = (overrides: Partial<EraListItem>): EraListItem => ({
  id: 'era',
  checkNumber: 'CHK',
  payerName: 'Payer',
  billingProviderName: '',
  source: 'clearing-house',
  paymentDate: '2026-09-10',
  paymentAmount: 100,
  claimCount: 1,
  matchedCount: 1,
  unmatchedCount: 0,
  tags: [],
  ...overrides,
});

function renderList(): void {
  render(
    <MemoryRouter initialEntries={['/eras']}>
      <Routes>
        <Route path="/eras" element={<ERAList />} />
        <Route path="/eras/new" element={<div>manual remit page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

const selectStatus = (status: 'Active' | 'Voided'): void => {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'ERA Status' }));
  fireEvent.click(screen.getByRole('option', { name: status }));
};

describe('ERAList', () => {
  afterEach(() => vi.useRealTimers());

  beforeEach(() => {
    searchBillingErasMock.mockReset().mockResolvedValue({
      eras: [
        era({
          id: 'm',
          checkNumber: 'CHK-10422',
          source: 'manual',
          billingProviderName: 'Brightside Pediatrics LLC',
          claimCount: 3,
          matchedCount: 3,
        }),
        era({
          id: 'x',
          checkNumber: 'EFT-88213',
          source: 'x12-import',
          claimCount: 5,
          matchedCount: 4,
          unmatchedCount: 1,
        }),
        era({
          id: 'c',
          checkNumber: '11111',
          source: 'clearing-house',
          claimCount: 1,
          matchedCount: 0,
          unmatchedCount: 1,
        }),
      ],
      total: 3,
    });
  });

  it('lists each ERA with its billing provider, source and matched claims', async () => {
    renderList();
    expect(await screen.findByTestId('row-m')).toBeInTheDocument();
    expect(screen.getByTestId('grid-headers')).toHaveTextContent(
      'Check No.|Check Date|Amount|Payer|Billing Provider|Source|Claims|Tags'
    );

    const manual = within(screen.getByTestId('row-m'));
    expect(manual.getByText('Brightside Pediatrics LLC')).toBeInTheDocument();
    expect(manual.getByText('Manual')).toBeInTheDocument();
    expect(manual.getByText('3/3 matched')).toBeInTheDocument();

    const imported = within(screen.getByTestId('row-x'));
    expect(imported.getByText('Imported X12/835')).toBeInTheDocument();
    expect(imported.getByText('4/5 matched')).toBeInTheDocument();
    expect(imported.getByText('-')).toBeInTheDocument();

    expect(within(screen.getByTestId('row-c')).getByText('Clearing House')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'ERA Status' })).toHaveTextContent('Active');
    expect(searchBillingErasMock).toHaveBeenLastCalledWith(expect.anything(), {
      status: 'active',
      pageSize: 25,
      offset: 0,
    });
  });

  it('resets pagination on status changes and keeps the status on later pages', async () => {
    renderList();
    await screen.findByTestId('row-m');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(searchBillingErasMock).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'active', offset: 25 })
    );
    searchBillingErasMock.mockResolvedValue({ eras: [era({ id: 'voided' })], total: 30 });
    selectStatus('Voided');
    expect(await screen.findByTestId('row-voided')).toBeInTheDocument();
    expect(screen.queryByTestId('row-m')).not.toBeInTheDocument();
    expect(searchBillingErasMock).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'voided', offset: 0 })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(searchBillingErasMock).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'voided', offset: 25 })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByRole('combobox', { name: 'ERA Status' })).toHaveTextContent('Active');
    expect(searchBillingErasMock).toHaveBeenLastCalledWith(expect.anything(), {
      status: 'active',
      pageSize: 25,
      offset: 0,
    });
  });

  it('keeps the selected status when closing the import dialog', async () => {
    renderList();
    await screen.findByTestId('row-m');
    selectStatus('Voided');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(await screen.findByText('Import 835'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(searchBillingErasMock).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'voided' })
    );
  });

  it('does not let an older active search replace the voided results', async () => {
    let resolveActive!: (result: { eras: EraListItem[]; total: number }) => void;
    searchBillingErasMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveActive = resolve;
      })
    );
    searchBillingErasMock.mockResolvedValue({ eras: [era({ id: 'voided' })], total: 1 });
    renderList();
    selectStatus('Voided');
    await screen.findByTestId('row-voided');
    await act(async () => resolveActive({ eras: [era({ id: 'active' })], total: 1 }));
    expect(screen.getByTestId('row-voided')).toBeInTheDocument();
    expect(screen.queryByTestId('row-active')).not.toBeInTheDocument();
  });

  it('cancels a pending text search when changing status or clearing filters', async () => {
    renderList();
    await screen.findByTestId('row-m');
    vi.useFakeTimers();
    fireEvent.change(screen.getByRole('textbox', { name: 'Check Number' }), { target: { value: 'CHK-1' } });
    selectStatus('Voided');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(searchBillingErasMock).toHaveBeenCalledTimes(2);
    expect(searchBillingErasMock).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'voided', checkNumber: 'CHK-1' })
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Check Number' }), { target: { value: 'CHK-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(searchBillingErasMock).toHaveBeenCalledTimes(3);
    expect(searchBillingErasMock).toHaveBeenLastCalledWith(expect.anything(), {
      status: 'active',
      pageSize: 25,
      offset: 0,
    });
  });

  it('applies both text filters when they are edited within the debounce window', async () => {
    renderList();
    await screen.findByTestId('row-m');
    vi.useFakeTimers();
    fireEvent.change(screen.getByRole('textbox', { name: 'Check Number' }), { target: { value: 'CHK-1' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    fireEvent.change(screen.getByPlaceholderText('Search by patient name or PCN...'), { target: { value: 'Lee' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(searchBillingErasMock).toHaveBeenCalledTimes(2);
    expect(searchBillingErasMock).toHaveBeenLastCalledWith(expect.anything(), {
      status: 'active',
      pageSize: 25,
      offset: 0,
      checkNumber: 'CHK-1',
      searchText: 'Lee',
    });
  });

  it('adds an ERA by importing an 835 or keying one in', async () => {
    renderList();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Paste an ERA in X12 format')).toBeInTheDocument();
    expect(screen.getByText('Key in a paper or PDF remit')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Enter Manually'));
    expect(await screen.findByText('manual remit page')).toBeInTheDocument();
  });

  it('opens the 835 import from the same menu', async () => {
    renderList();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(await screen.findByText('Import 835'));
    expect(within(await screen.findByRole('dialog')).getByText('Import ERA')).toBeInTheDocument();
  });

  it("shows each ERA's tags", async () => {
    searchBillingErasMock.mockResolvedValue({
      eras: [era({ id: 't', tags: ['needs-review', 'deposited'] })],
      total: 1,
    });
    renderList();

    const row = within(await screen.findByTestId('row-t'));
    expect(row.getByText('needs-review')).toBeInTheDocument();
    expect(row.getByText('deposited')).toBeInTheDocument();
  });

  it('filters by ERA tags, offering only user-defined tags', async () => {
    const user = userEvent.setup();
    renderList();

    const tagsField = await screen.findByLabelText('Tags');
    await waitFor(() => expect(tagsField).not.toBeDisabled());
    await user.click(tagsField);
    await user.click(await screen.findByLabelText('Include'));
    expect(screen.queryByRole('option', { name: 'Hold' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: 'needs-review' }));
    await user.click(screen.getByLabelText('Exclude'));
    await user.click(await screen.findByRole('option', { name: 'deposited' }));

    await waitFor(() =>
      expect(searchBillingErasMock).toHaveBeenLastCalledWith(
        {},
        expect.objectContaining({ tag: ['needs-review'], excludeTag: ['deposited'] })
      )
    );
    expect(searchBillingErasMock.mock.lastCall?.[1]).not.toHaveProperty('tagMatch');
  });

  it('adds a tag to every selected ERA', async () => {
    tagBillingEraMock.mockReset().mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    renderList();
    await screen.findByTestId('row-m');

    expect(screen.queryByRole('button', { name: 'Actions' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Select all rows' }));
    await user.click(screen.getByRole('button', { name: 'Actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Add tag' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Add tag to ERAs')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('combobox', { name: 'Tag' }));
    expect(screen.queryByRole('option', { name: /^Hold/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: /needs-review/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add tag' }));

    await waitFor(() => expect(tagBillingEraMock).toHaveBeenCalledTimes(3));
    ['m', 'x', 'c'].forEach((eraId) =>
      expect(tagBillingEraMock).toHaveBeenCalledWith({}, { eraId, action: 'add', tagName: 'needs-review' })
    );
  });

  it("offers a selected ERA's undefined tag for removal, but never for adding", async () => {
    tagBillingEraMock.mockReset().mockResolvedValue({ ok: true });
    searchBillingErasMock.mockResolvedValue({ eras: [era({ id: 'o', tags: ['old-name'] })], total: 1 });
    const user = userEvent.setup();
    renderList();
    await screen.findByTestId('row-o');
    await user.click(screen.getByRole('button', { name: 'Select all rows' }));

    await user.click(screen.getByRole('button', { name: 'Actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Add tag' }));
    let dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('combobox', { name: 'Tag' }));
    await screen.findByRole('option', { name: /needs-review/ });
    expect(screen.queryByRole('option', { name: /old-name/ })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove tag' }));
    dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('combobox', { name: 'Tag' }));
    await user.click(await screen.findByRole('option', { name: /old-name/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Remove tag' }));

    await waitFor(() =>
      expect(tagBillingEraMock).toHaveBeenCalledWith({}, { eraId: 'o', action: 'remove', tagName: 'old-name' })
    );
  });

  it('waits for every ERA when one fails, refreshes the list, then reports the failure', async () => {
    let resolveSlow!: () => void;
    tagBillingEraMock.mockReset().mockImplementation(async (_client: unknown, { eraId }: { eraId: string }) => {
      if (eraId === 'x') throw new Error('version conflict');
      if (eraId === 'c') await new Promise<void>((resolve) => (resolveSlow = resolve));
      return { ok: true };
    });
    const user = userEvent.setup();
    renderList();
    await screen.findByTestId('row-m');

    await user.click(screen.getByRole('button', { name: 'Select all rows' }));
    await user.click(screen.getByRole('button', { name: 'Actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Add tag' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('combobox', { name: 'Tag' }));
    await user.click(await screen.findByRole('option', { name: /needs-review/ }));
    const searchesBefore = searchBillingErasMock.mock.calls.length;
    await user.click(within(dialog).getByRole('button', { name: 'Add tag' }));

    // the failure alone neither refreshes nor reports while another ERA is still being tagged
    await waitFor(() => expect(tagBillingEraMock).toHaveBeenCalledTimes(3));
    expect(searchBillingErasMock).toHaveBeenCalledTimes(searchesBefore);
    expect(within(dialog).queryByText(/Failed to update/)).not.toBeInTheDocument();

    // the refresh is slow too: a retry must wait for it, or an older search could land last
    let resolveSearch!: (result: { eras: EraListItem[]; total: number }) => void;
    searchBillingErasMock.mockImplementationOnce(() => new Promise((resolve) => (resolveSearch = resolve)));
    await act(async () => resolveSlow());

    await waitFor(() => expect(searchBillingErasMock).toHaveBeenCalledTimes(searchesBefore + 1));
    expect(within(dialog).getByRole('button', { name: 'Add tag' })).toBeDisabled();
    expect(within(dialog).queryByText(/Failed to update/)).not.toBeInTheDocument();

    await act(async () => resolveSearch({ eras: [era({ id: 'm' })], total: 1 }));

    expect(await within(dialog).findByText('Failed to update 1 of 3 ERAs: version conflict')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Add tag' })).toBeEnabled();
    expect(searchBillingErasMock).toHaveBeenCalledTimes(searchesBefore + 1);
  });
});
