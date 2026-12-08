import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { BillingClaimItem } from 'utils/lib/types/data/billing/billing.types';
import { AR_STAGE, emptyClaimStatusValues } from 'utils/lib/types/data/billing/claim-status';
import { CLAIMS_LIST_COLUMNS_BY_ID, ClaimsListColumnId } from 'utils/lib/types/data/billing/claims-list-columns';
import { shownClaimsListColumnIds } from 'utils/lib/types/data/billing/claims-list-view.schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ClaimsList from '../../src/pages/ClaimsList';

const {
  searchBillingClaimsMock,
  runBillingRulesEngineMock,
  exportBillingClaimsMock,
  getBillingClaimsExportStatusMock,
  searchBillingNonInsuranceOrgsMock,
  pollExportTaskMock,
  downloadTextFileMock,
  searchBillingPatientsMock,
  searchBillingServicesMock,
  checkBillingNioInvoiceMock,
  searchBillingTagsMock,
  searchBillingProcedureCodesMock,
  mockOystehrZambda,
} = vi.hoisted(() => ({
  searchBillingClaimsMock: vi.fn(),
  runBillingRulesEngineMock: vi.fn(),
  exportBillingClaimsMock: vi.fn(),
  getBillingClaimsExportStatusMock: vi.fn(),
  searchBillingNonInsuranceOrgsMock: vi.fn().mockResolvedValue({ organizations: [] }),
  pollExportTaskMock: vi.fn(),
  downloadTextFileMock: vi.fn(),
  searchBillingPatientsMock: vi.fn().mockResolvedValue({ patients: [] }),
  searchBillingServicesMock: vi.fn().mockResolvedValue({ services: [] }),
  checkBillingNioInvoiceMock: vi.fn(),
  searchBillingTagsMock: vi.fn().mockResolvedValue({ tags: [] }),
  searchBillingProcedureCodesMock: vi.fn().mockResolvedValue({ codes: [] }),
  mockOystehrZambda: {},
}));

vi.mock('../../src/api/api', () => ({
  searchBillingClaims: searchBillingClaimsMock,
  runBillingRulesEngine: runBillingRulesEngineMock,
  exportBillingClaims: exportBillingClaimsMock,
  getBillingClaimsExportStatus: getBillingClaimsExportStatusMock,
  searchBillingNonInsuranceOrgs: searchBillingNonInsuranceOrgsMock,
  searchBillingPatients: searchBillingPatientsMock,
  searchBillingPayers: vi.fn().mockResolvedValue({ payers: [] }),
  searchBillingCustomInsuranceOrgs: vi.fn().mockResolvedValue({ organizations: [] }),
  // Preloaded on mount — without this export the load explodes after the test body has finished.
  searchBillingServices: searchBillingServicesMock,
  searchBillingTags: searchBillingTagsMock,
  checkBillingNioInvoice: checkBillingNioInvoiceMock,
  searchBillingProcedureCodes: searchBillingProcedureCodesMock,
}));

// mockOystehrZambda is a stable reference, like the real store-backed hook returns — a fresh object on
// every call would change identity on every render, making every oystehrZambda-dependent useCallback
// (and therefore every "search on mount" useEffect keyed on it) re-fire on every render, forever.
vi.mock('../../src/hooks/useAppClients', () => ({
  useApiClients: () => ({
    oystehrZambda: mockOystehrZambda,
  }),
}));

const { enqueueSnackbarMock } = vi.hoisted(() => ({ enqueueSnackbarMock: vi.fn() }));

vi.mock('notistack', () => ({
  enqueueSnackbar: enqueueSnackbarMock,
  SnackbarProvider: ({ children }: { children?: ReactNode }) => children ?? null,
}));

vi.mock('../../src/components/BillingDataGrid', () => ({
  dataGridSlots: (props?: { onExportCsv?: () => void; exporting?: boolean }) => ({ exportSlot: props }),
  dataGridSx: {},
}));

const { useInvoicingInBillingAppMock } = vi.hoisted(() => ({
  useInvoicingInBillingAppMock: vi.fn(() => true),
}));

vi.mock('../../src/hooks/useInvoicingInBillingApp', () => ({
  useInvoicingInBillingApp: useInvoicingInBillingAppMock,
}));

vi.mock('../../src/components/SendInvoiceDialog', () => ({
  SendInvoiceDialog: ({ claim, onSent }: { claim: BillingClaimItem; onSent: () => void }) => (
    <div role="dialog" aria-label="Send Invoice">
      {claim.id}
      <button type="button" onClick={onSent}>
        Sent
      </button>
    </div>
  ),
}));

vi.mock('../../src/components/NioInvoiceDialog', () => ({
  NioInvoiceDialog: ({ claimIds, onCreated }: { claimIds: string[]; onCreated: () => void }) => (
    <div role="dialog" aria-label="Create NIO Invoice">
      {claimIds.join(',')}
      <button type="button" onClick={onCreated}>
        Created
      </button>
    </div>
  ),
}));

vi.mock('../../src/utils/pollExportTask', () => ({
  pollExportTask: pollExportTaskMock,
}));

vi.mock('../../src/utils/downloadFile', () => ({
  downloadTextFile: downloadTextFileMock,
}));

// DataGridPro doesn't render rows under jsdom (no layout/ResizeObserver). Replace it with a minimal
// stand-in that renders the shown column headers and one checkbox per row honoring isRowSelectable —
// enough to exercise the page's columns and selection → submit wiring without depending on MUI's
// virtualization.
vi.mock('@mui/x-data-grid-pro', () => ({
  useGridApiRef: () => ({ current: null }),
  DataGridPro: ({
    columns = [],
    columnVisibilityModel = {},
    rows,
    isRowSelectable,
    rowSelectionModel = [],
    onRowSelectionModelChange,
    paginationModel,
    onPaginationModelChange,
    onSortModelChange,
    slots,
  }: {
    columns?: { field: string; headerName?: string }[];
    columnVisibilityModel?: Record<string, boolean>;
    rows: BillingClaimItem[];
    isRowSelectable?: (params: { row: BillingClaimItem }) => boolean;
    rowSelectionModel?: (string | number)[];
    onRowSelectionModelChange?: (model: (string | number)[]) => void;
    paginationModel?: { page: number; pageSize: number };
    onPaginationModelChange?: (model: { page: number; pageSize: number }) => void;
    onSortModelChange?: (model: { field: string; sort: 'asc' | 'desc' }[]) => void;
    slots?: { exportSlot?: { onExportCsv?: () => void; exporting?: boolean } };
  }) => (
    <div>
      <div>
        {columns
          .filter((column) => columnVisibilityModel[column.field] !== false)
          .map((column) => (
            <span key={column.field} role="columnheader">
              {column.headerName}
            </span>
          ))}
      </div>
      {slots?.exportSlot?.onExportCsv && (
        <button type="button" onClick={slots.exportSlot.onExportCsv} disabled={slots.exportSlot.exporting}>
          Export
        </button>
      )}
      {rows.map((row) => (
        <input
          key={row.id}
          type="checkbox"
          aria-label={`select ${row.patientName}`}
          disabled={isRowSelectable ? !isRowSelectable({ row }) : false}
          checked={rowSelectionModel.includes(row.id)}
          onChange={(e) =>
            onRowSelectionModelChange?.(
              e.target.checked ? [...rowSelectionModel, row.id] : rowSelectionModel.filter((id) => id !== row.id)
            )
          }
        />
      ))}
      <button
        type="button"
        aria-label="next page"
        onClick={() =>
          onPaginationModelChange?.({
            page: (paginationModel?.page ?? 0) + 1,
            pageSize: paginationModel?.pageSize ?? 25,
          })
        }
      >
        next page
      </button>
      <button type="button" onClick={() => onSortModelChange?.([{ field: 'billed', sort: 'desc' }])}>
        sort by billed
      </button>
    </div>
  ),
}));

const makeRow = (
  id: string,
  patientName: string,
  arStage: string,
  rulesEngine?: BillingClaimItem['rulesEngine']
): BillingClaimItem => ({
  id,
  type: 'professional',
  status: '',
  statuses: {
    ...emptyClaimStatusValues(),
    arStage,
  },
  rulesEngine,
  patientName,
  patientDob: '1990-01-01',
  payerName: 'Acme',
  payerId: 'P1',
  nonInsurancePayerName: '',
  memberId: '',
  service: undefined,
  serviceDate: '2026-01-02',
  facility: '',
  renderingProvider: '',
  billed: 0,
  allowed: 0,
  insurancePaid: 0,
  patientResp: 0,
  patientPaid: 0,
  writeOffsTotal: 0,
  claimBalance: 0,
  adjudicated: true,
  responsibleParty: '',
  tags: [],
});

function renderList(): void {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ClaimsList />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

// ClaimsList restores/persists filters under this sessionStorage key — see CLAIMS_LIST_FILTERS_STORAGE_KEY
// in src/pages/ClaimsList.tsx. Every test gets a clean slate so one test's typed filters can't leak
// into the next test's initial restore.
const FILTERS_STORAGE_KEY = 'billing.claimsListFilters';

beforeEach(() => {
  sessionStorage.clear();
});

describe('ClaimsList — submit claims', () => {
  beforeEach(() => {
    searchBillingClaimsMock.mockReset();
    runBillingRulesEngineMock.mockReset();
    enqueueSnackbarMock.mockReset();
  });

  it('lets claims in different AR stages be selected together and kicks off the rules for all of them', async () => {
    searchBillingClaimsMock.mockResolvedValue({
      claims: [
        makeRow('c-ins', 'Insurable Patient', AR_STAGE.insurancePayer, 'claim-submission'),
        makeRow('c-self', 'Self-Pay Patient', AR_STAGE.patient, 'patient-ar-pre-invoice'),
        makeRow('c-adj', 'Adjudicated', AR_STAGE.insurancePayer, 'post-adjudication'),
        makeRow('c-cov', 'Covered Patient AR', AR_STAGE.patient),
      ],
      total: 3,
    });
    runBillingRulesEngineMock.mockResolvedValue({
      results: [
        { claimId: 'c-ins', taskId: 'task-1', engine: 'claim-submission' },
        { claimId: 'c-self', taskId: 'task-2', engine: 'patient-ar-pre-invoice' },
        { claimId: 'c-adj', taskId: 'task-3', engine: 'post-adjudication' },
      ],
    });
    renderList();

    const insurable = await screen.findByLabelText('select Insurable Patient');
    const selfPay = screen.getByLabelText('select Self-Pay Patient');
    const adjudicated = screen.getByLabelText('select Adjudicated');
    expect(insurable).toBeEnabled();
    expect(selfPay).toBeEnabled();
    expect(adjudicated).toBeEnabled();
    // A row no engine applies to (Patient AR with coverage) stays unselectable.
    expect(screen.getByLabelText('select Covered Patient AR')).toBeDisabled();

    fireEvent.click(insurable);
    fireEvent.click(selfPay);
    fireEvent.click(adjudicated);

    fireEvent.click(await screen.findByRole('button', { name: 'Run Rules (3)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Run Rules' }));

    await waitFor(() =>
      expect(runBillingRulesEngineMock).toHaveBeenCalledWith(
        {},
        { claimIds: ['c-ins', 'c-self', 'c-adj'], submissionType: 'new', submissionInsurance: 'primary' }
      )
    );
    expect(enqueueSnackbarMock).toHaveBeenCalledWith(
      'Rules started for 3 claim(s) — each claim will be submitted, made ready to invoice, or held shortly. ' +
        'Refresh to see the results.',
      { variant: 'info' }
    );
  });

  it('surfaces a kickoff failure as an error snackbar', async () => {
    searchBillingClaimsMock.mockResolvedValue({
      claims: [makeRow('c-ins', 'Insurable Patient', AR_STAGE.insurancePayer, 'claim-submission')],
      total: 1,
    });
    runBillingRulesEngineMock.mockRejectedValue(new Error('kickoff failed'));
    renderList();

    fireEvent.click(await screen.findByLabelText('select Insurable Patient'));
    fireEvent.click(await screen.findByRole('button', { name: 'Run Rules (1)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Run Rules' }));

    await waitFor(() =>
      expect(enqueueSnackbarMock).toHaveBeenCalledWith('kickoff failed', {
        variant: 'error',
      })
    );
  });

  it('clears the selection when the claims reload (e.g. on page change)', async () => {
    searchBillingClaimsMock.mockResolvedValue({
      claims: [makeRow('c-ins', 'Insurable Patient', AR_STAGE.insurancePayer, 'claim-submission')],
      total: 50,
    });
    renderList();

    fireEvent.click(await screen.findByLabelText('select Insurable Patient'));
    expect(await screen.findByRole('button', { name: 'Run Rules (1)' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'next page' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: /^Run Rules \(/ })).not.toBeInTheDocument());
  });
});

describe('ClaimsList — send invoice', () => {
  it('offers Send Patient Invoice for one claim that can be invoiced and reloads the claims once it is sent', async () => {
    const patientArRow = (id: string, patientName: string, patientArStatus: string): BillingClaimItem => ({
      ...makeRow(id, patientName, AR_STAGE.patient, 'patient-ar-pre-invoice'),
      statuses: { ...emptyClaimStatusValues(), arStage: AR_STAGE.patient, patientArStatus },
    });
    searchBillingClaimsMock.mockReset().mockResolvedValue({
      claims: [
        patientArRow('c-ready', 'Ready Patient', 'ready-to-invoice'),
        patientArRow('c-new', 'New Patient', 'not-invoiced'),
      ],
      total: 2,
    });
    renderList();

    fireEvent.click(await screen.findByLabelText('select New Patient'));
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    const sendInvoice = screen.getByRole('menuitem', { name: 'Send Patient Invoice' });
    expect(sendInvoice).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByLabelText('select Ready Patient'));
    expect(sendInvoice).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByLabelText('select New Patient'));
    fireEvent.click(sendInvoice);

    const dialog = await screen.findByRole('dialog', { name: 'Send Invoice' });
    expect(dialog).toHaveTextContent('c-ready');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sent' }));

    await waitFor(() => expect(searchBillingClaimsMock).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog', { name: 'Send Invoice' })).not.toBeInTheDocument();
  });
});

describe('ClaimsList — create NIO invoice', () => {
  const nioRow = (id: string, patientName: string): BillingClaimItem => ({
    ...makeRow(id, patientName, AR_STAGE.nonInsurancePayer, 'non-insurance-payer-pre-invoice'),
    statuses: {
      ...emptyClaimStatusValues(),
      arStage: AR_STAGE.nonInsurancePayer,
      nonInsuranceArStatus: 'ready-to-invoice',
    },
  });

  beforeEach(() => {
    useInvoicingInBillingAppMock.mockReturnValue(true);
    checkBillingNioInvoiceMock.mockReset();
    searchBillingClaimsMock.mockReset().mockResolvedValue({
      claims: [nioRow('c-1', 'First Patient'), nioRow('c-2', 'Second Patient')],
      total: 2,
    });
  });

  it('keeps Create NIO Invoice disabled with the broken rule until the server confirms the claims', async () => {
    checkBillingNioInvoiceMock.mockResolvedValue({
      invoiceable: false,
      reason: 'All claims must have the same service facility',
    });
    renderList();

    const first = await screen.findByLabelText('select First Patient');
    fireEvent.click(first);
    const second = screen.getByLabelText('select Second Patient');
    fireEvent.click(second);
    const actions = screen.getByRole('button', { name: 'Actions' });
    fireEvent.click(actions);

    const createInvoice = screen.getByRole('menuitem', { name: 'Create NIO Invoice' });
    expect(createInvoice).toHaveAttribute('aria-disabled', 'true');
    await waitFor(() =>
      expect(checkBillingNioInvoiceMock).toHaveBeenCalledWith(mockOystehrZambda, {
        claimIds: ['c-1', 'c-2'],
      })
    );
    const user = userEvent.setup();
    await user.hover(createInvoice.parentElement!);
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent('All claims must have the same service facility.');
    expect(createInvoice).toHaveAttribute('aria-disabled', 'true');
  });

  it('spins on Create NIO Invoice while the claims are checked', async () => {
    let resolveCheck: (result: { invoiceable: boolean }) => void = () => {};
    checkBillingNioInvoiceMock.mockReturnValue(
      new Promise((resolve) => {
        resolveCheck = resolve;
      })
    );
    renderList();

    const first = await screen.findByLabelText('select First Patient');
    fireEvent.click(first);
    const actions = screen.getByRole('button', { name: 'Actions' });
    fireEvent.click(actions);

    const checking = screen.getByRole('menuitem', { name: 'Create NIO Invoice' });
    expect(within(checking).getByRole('progressbar', { hidden: true })).toBeInTheDocument();

    resolveCheck({
      invoiceable: true,
    });

    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Create NIO Invoice' })).not.toHaveAttribute('aria-disabled')
    );
    const checked = screen.getByRole('menuitem', { name: 'Create NIO Invoice' });
    expect(within(checked).queryByRole('progressbar', { hidden: true })).not.toBeInTheDocument();
  });

  it('opens the invoice dialog for claims that can be invoiced and reloads the claims once it is created', async () => {
    checkBillingNioInvoiceMock.mockResolvedValue({
      invoiceable: true,
    });
    renderList();

    const first = await screen.findByLabelText('select First Patient');
    fireEvent.click(first);
    const second = screen.getByLabelText('select Second Patient');
    fireEvent.click(second);
    const actions = screen.getByRole('button', { name: 'Actions' });
    fireEvent.click(actions);

    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Create NIO Invoice' })).not.toHaveAttribute('aria-disabled')
    );
    const createInvoice = screen.getByRole('menuitem', { name: 'Create NIO Invoice' });
    fireEvent.click(createInvoice);

    const dialog = await screen.findByRole('dialog', { name: 'Create NIO Invoice' });
    expect(dialog).toHaveTextContent('c-1,c-2');
    const created = within(dialog).getByRole('button', { name: 'Created' });
    fireEvent.click(created);

    await waitFor(() => expect(searchBillingClaimsMock).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog', { name: 'Create NIO Invoice' })).not.toBeInTheDocument();
  });

  it('checks the claims again each time the menu opens', async () => {
    checkBillingNioInvoiceMock.mockResolvedValue({
      invoiceable: true,
    });
    renderList();

    const first = await screen.findByLabelText('select First Patient');
    fireEvent.click(first);
    const actions = screen.getByRole('button', { name: 'Actions' });
    fireEvent.click(actions);
    await waitFor(() => expect(checkBillingNioInvoiceMock).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(screen.getByRole('menu'), {
      key: 'Escape',
    });
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());

    fireEvent.click(actions);

    await waitFor(() => expect(checkBillingNioInvoiceMock).toHaveBeenCalledTimes(2));
  });

  it('reaches an enabled Create NIO Invoice with the arrow keys', async () => {
    checkBillingNioInvoiceMock.mockResolvedValue({
      invoiceable: true,
    });
    renderList();

    const first = await screen.findByLabelText('select First Patient');
    fireEvent.click(first);
    const actions = screen.getByRole('button', { name: 'Actions' });
    fireEvent.click(actions);
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Create NIO Invoice' })).not.toHaveAttribute('aria-disabled')
    );
    const user = userEvent.setup();
    await user.keyboard('{ArrowUp}');

    const createInvoice = screen.getByRole('menuitem', { name: 'Create NIO Invoice' });
    expect(createInvoice).toHaveFocus();
  });

  it('offers Create NIO Invoice when invoicing in the billing app is off', async () => {
    useInvoicingInBillingAppMock.mockReturnValue(false);
    checkBillingNioInvoiceMock.mockResolvedValue({
      invoiceable: true,
    });
    renderList();

    const first = await screen.findByLabelText('select First Patient');
    fireEvent.click(first);
    const actions = screen.getByRole('button', { name: 'Actions' });
    fireEvent.click(actions);

    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Create NIO Invoice' })).not.toHaveAttribute('aria-disabled')
    );
    expect(screen.queryByRole('menuitem', { name: 'Send Patient Invoice' })).not.toBeInTheDocument();
  });
});

describe('ClaimsList — export', () => {
  const clickExport = async (): Promise<void> => {
    const button = await screen.findByRole('button', { name: 'Export' });
    fireEvent.click(button);
  };

  beforeEach(() => {
    searchBillingClaimsMock.mockReset();
    exportBillingClaimsMock.mockReset();
    pollExportTaskMock.mockReset();
    downloadTextFileMock.mockReset();
    enqueueSnackbarMock.mockReset();

    searchBillingClaimsMock.mockResolvedValue({
      claims: [makeRow('c-1', 'Insurable Patient', AR_STAGE.insurancePayer)],
      total: 1_800,
    });
    exportBillingClaimsMock.mockResolvedValue({ taskId: 'task-1' });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        text: () => Promise.resolve('Claim ID,Patient Name\nc-1,"Doe, Jane"'),
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The grid only ever holds one page, so the export has to come from the backend, not the rows.
  it('exports every claim the current filters match, not the page on screen', async () => {
    pollExportTaskMock.mockResolvedValue({
      status: 'completed',
      downloadUrl: 'https://signed.example/claims.csv',
    });
    renderList();

    const search = await screen.findByPlaceholderText(/Search by patient name/);
    fireEvent.change(search, {
      target: {
        value: 'Smith',
      },
    });
    await waitFor(() => expect(searchBillingClaimsMock).toHaveBeenLastCalledWith({}, expect.anything()));

    await clickExport();

    // It writes the columns on screen: here, the default ones.
    await waitFor(() =>
      expect(exportBillingClaimsMock).toHaveBeenCalledWith(
        {},
        { searchText: 'Smith', columns: shownClaimsListColumnIds({}) }
      )
    );
    expect(exportBillingClaimsMock.mock.calls[0][1]).not.toHaveProperty('offset');
    expect(exportBillingClaimsMock.mock.calls[0][1]).not.toHaveProperty('pageSize');

    await waitFor(() => expect(downloadTextFileMock).toHaveBeenCalled());
    const [fileName, contents] = downloadTextFileMock.mock.calls[0];
    expect(fileName).toMatch(/^claims-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(contents).toBe('Claim ID,Patient Name\nc-1,"Doe, Jane"');
  });

  it('reports why an export failed instead of downloading nothing', async () => {
    pollExportTaskMock.mockResolvedValue({
      status: 'failed',
      error: 'payer lookup timed out',
    });
    renderList();

    await clickExport();

    await waitFor(() =>
      expect(enqueueSnackbarMock).toHaveBeenCalledWith('payer lookup timed out', { variant: 'error' })
    );
    expect(downloadTextFileMock).not.toHaveBeenCalled();
  });

  it('still downloads a partial export, but says it is partial', async () => {
    pollExportTaskMock.mockResolvedValue({
      status: 'completed',
      downloadUrl: 'https://signed.example/claims.csv',
      incomplete: true,
    });
    renderList();

    await clickExport();

    await waitFor(() => expect(downloadTextFileMock).toHaveBeenCalled());
    expect(enqueueSnackbarMock).toHaveBeenCalledWith(expect.stringMatching(/may be missing/), { variant: 'warning' });
  });

  it('surfaces a timeout rather than leaving the button spinning', async () => {
    pollExportTaskMock.mockRejectedValue(new Error('Export timed out'));
    renderList();

    await clickExport();

    await waitFor(() => expect(enqueueSnackbarMock).toHaveBeenCalledWith('Export timed out', { variant: 'error' }));
    expect(await screen.findByRole('button', { name: 'Export' })).toBeEnabled();
  });
});

describe('ClaimsList — search', () => {
  beforeEach(() => {
    searchBillingClaimsMock.mockReset();
    searchBillingClaimsMock.mockResolvedValue({
      claims: [],
      total: 0,
    });
  });

  it('names the fields the one box searches, and which of them have to be exact', async () => {
    renderList();

    const search = await screen.findByPlaceholderText(/patient name, provider name, patient ID, PCN, or claim ID/);
    expect(search).toBeInTheDocument();
    const hint = screen.getByText(/Patient ID, PCN, and claim ID must be entered in full/);
    expect(hint).toBeInTheDocument();
  });

  it('sends what was typed as one searchText once the debounce settles', async () => {
    renderList();

    const search = await screen.findByPlaceholderText(/Search by patient name/);
    fireEvent.change(search, {
      target: {
        value: 'Smith',
      },
    });

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenLastCalledWith(
        {},
        expect.objectContaining({
          searchText: 'Smith',
        })
      )
    );
  });
});

const INCOMPLETE_WARNING = /Some claims may be missing from these results/;

describe('ClaimsList — incomplete results', () => {
  beforeEach(() => {
    searchBillingClaimsMock.mockReset();
  });

  it('warns that claims may be missing when the search could not see everything', async () => {
    searchBillingClaimsMock.mockResolvedValue({
      claims: [makeRow('c-ins', 'Insurable Patient', AR_STAGE.insurancePayer)],
      total: 1,
      incomplete: true,
    });
    renderList();

    expect(await screen.findByText(INCOMPLETE_WARNING)).toBeInTheDocument();
  });

  it('stays quiet when the search saw everything', async () => {
    searchBillingClaimsMock.mockResolvedValue({
      claims: [makeRow('c-ins', 'Insurable Patient', AR_STAGE.insurancePayer)],
      total: 1,
      incomplete: false,
    });
    renderList();

    await waitFor(() => expect(searchBillingClaimsMock).toHaveBeenCalled());
    expect(screen.queryByText(INCOMPLETE_WARNING)).not.toBeInTheDocument();
  });

  it('stays quiet for a response that predates the flag', async () => {
    searchBillingClaimsMock.mockResolvedValue({
      claims: [],
      total: 0,
    });
    renderList();

    await waitFor(() => expect(searchBillingClaimsMock).toHaveBeenCalled());
    expect(screen.queryByText(INCOMPLETE_WARNING)).not.toBeInTheDocument();
  });

  it('shows the error instead of the warning when the search failed', async () => {
    searchBillingClaimsMock.mockRejectedValue(new Error('search exploded'));
    renderList();

    expect(await screen.findByText('search exploded')).toBeInTheDocument();
    expect(screen.queryByText(INCOMPLETE_WARNING)).not.toBeInTheDocument();
  });

  it('clears the warning once a later search comes back complete', async () => {
    searchBillingClaimsMock.mockResolvedValueOnce({
      claims: [makeRow('c-ins', 'Insurable Patient', AR_STAGE.insurancePayer)],
      total: 50,
      incomplete: true,
    });
    searchBillingClaimsMock.mockResolvedValue({
      claims: [makeRow('c-ins', 'Insurable Patient', AR_STAGE.insurancePayer)],
      total: 50,
      incomplete: false,
    });
    renderList();

    expect(await screen.findByText(INCOMPLETE_WARNING)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'next page' }));

    await waitFor(() => expect(screen.queryByText(INCOMPLETE_WARNING)).not.toBeInTheDocument());
  });
});

describe('ClaimsList — persisted filters', () => {
  beforeEach(() => {
    searchBillingClaimsMock.mockReset();
    searchBillingClaimsMock.mockResolvedValue({ claims: [], total: 0 });
  });

  it('restores filters saved from a previous visit and searches with them right away', async () => {
    sessionStorage.setItem(
      FILTERS_STORAGE_KEY,
      JSON.stringify({
        searchText: 'Jones',
        arStageFilter: [AR_STAGE.insurancePayer],
        statusFilter: ['submitted'],
        tagFilter: [],
        createdFrom: '2026-01-01',
        createdTo: '2026-01-31',
        serviceDateFrom: '2026-02-01',
        serviceDateTo: '2026-02-15',
        selectedPayers: [{ id: 'payer-rcm-1', name: 'Acme Payer', payerId: 'PAY1' }],
        selectedPatients: [{ id: 'patient-1', name: 'Jones, Alex' }],
        typeFilter: ['professional'],
        selectedServices: [{ name: 'Office Visit' }],
        paginationModel: { page: 2, pageSize: 50 },
      })
    );

    renderList();

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenCalledWith(
        {},
        expect.objectContaining({
          searchText: 'Jones',
          arStage: [AR_STAGE.insurancePayer],
          status: ['submitted'],
          createdFrom: '2026-01-01',
          createdTo: '2026-01-31',
          serviceDateFrom: '2026-02-01',
          serviceDateTo: '2026-02-15',
          payerId: ['PAY1'],
          patientId: ['patient-1'],
          type: ['professional'],
          service: ['Office Visit'],
          pageSize: 50,
          offset: 100,
        })
      )
    );

    // The restored search text is reflected in the input, not just sent to the backend.
    expect(await screen.findByPlaceholderText(/Search by patient name/)).toHaveValue('Jones');
  });

  it('never restores the patient PHI fields that were stripped before persisting', async () => {
    sessionStorage.setItem(
      FILTERS_STORAGE_KEY,
      JSON.stringify({
        searchText: '',
        arStageFilter: [],
        statusFilter: [],
        tagFilter: [],
        createdFrom: '',
        createdTo: '',
        serviceDateFrom: '',
        serviceDateTo: '',
        selectedPayers: [],
        selectedPatients: [{ id: 'patient-1', name: 'Jones, Alex' }],
        typeFilter: [],
        selectedServices: [],
        paginationModel: { page: 0, pageSize: 25 },
      })
    );

    renderList();

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenCalledWith({}, expect.objectContaining({ patientId: ['patient-1'] }))
    );
    // Only id/name are ever written for the patient filter — dob, address, gender, and clinical
    // IDs never round-trip through sessionStorage even though the live selection carries them.
    expect(screen.getByText('Jones, Alex')).toBeInTheDocument();
  });

  it('ignores filters saved in the old single-value shape', async () => {
    sessionStorage.setItem(
      FILTERS_STORAGE_KEY,
      JSON.stringify({
        searchText: 'Jones',
        arStageFilter: AR_STAGE.insurancePayer,
        statusFilter: 'submitted',
        tagFilter: '',
        createdFrom: '',
        createdTo: '',
        serviceDateFrom: '',
        serviceDateTo: '',
        selectedPayer: null,
        selectedPatient: { id: 'patient-1', name: 'Jones, Alex' },
        typeFilter: 'professional',
        selectedService: null,
        paginationModel: { page: 2, pageSize: 50 },
      })
    );

    renderList();

    await waitFor(() => expect(searchBillingClaimsMock).toHaveBeenCalledWith({}, { pageSize: 25, offset: 0 }));
    expect(await screen.findByPlaceholderText(/Search by patient name/)).toHaveValue('');
  });

  it("saves the current filters to sessionStorage as they're changed, so a later visit can restore them", async () => {
    renderList();
    await waitFor(() => expect(searchBillingClaimsMock).toHaveBeenCalled());

    const search = await screen.findByPlaceholderText(/Search by patient name/);
    fireEvent.change(search, { target: { value: 'Smith' } });

    await waitFor(() => {
      const stored = JSON.parse(sessionStorage.getItem(FILTERS_STORAGE_KEY) ?? '{}');
      expect(stored.searchText).toBe('Smith');
    });
  });

  it('persists only id/name for a selected patient, stripping PHI like dob and address', async () => {
    searchBillingPatientsMock.mockResolvedValue({
      patients: [
        {
          id: 'patient-1',
          name: 'Jones, Alex',
          firstName: 'Alex',
          lastName: 'Jones',
          dob: '1990-01-01',
          gender: 'male',
          address: '123 Main St',
          clinicalId: 'clinical-1',
          clinicalFriendlyId: 'MRN-1',
        },
      ],
    });
    renderList();
    await waitFor(() => expect(searchBillingClaimsMock).toHaveBeenCalled());

    const patientCombobox = await screen.findByRole('combobox', { name: 'Patient' });
    fireEvent.mouseDown(patientCombobox);
    // Generous timeout: the option waits on a 300ms-debounced fetch, slow enough to flake at 1s.
    fireEvent.click(await screen.findByRole('option', { name: 'Jones, Alex' }, { timeout: 5000 }));

    await waitFor(() => {
      const stored = JSON.parse(sessionStorage.getItem(FILTERS_STORAGE_KEY) ?? '{}');
      // Only id/name round-trip through sessionStorage — dob, address, gender, and clinical IDs
      // from the selected option never get written.
      expect(stored.selectedPatients).toEqual([{ id: 'patient-1', name: 'Jones, Alex' }]);
    });
  });
});

describe('ClaimsList — columns', () => {
  const storedView = (layout: object): string =>
    JSON.stringify({
      searchText: '',
      arStageFilter: [],
      statusFilter: [],
      tagFilter: [],
      createdFrom: '',
      createdTo: '',
      serviceDateFrom: '',
      serviceDateTo: '',
      selectedPayers: [],
      selectedPatients: [],
      typeFilter: [],
      selectedServices: [],
      paginationModel: { page: 0, pageSize: 25 },
      layout,
    });

  const headers = (): string[] => screen.getAllByRole('columnheader').map((header) => header.textContent ?? '');

  const openColumns = async (): Promise<HTMLElement> => {
    fireEvent.click(await screen.findByRole('button', { name: 'Columns' }));
    return screen.findByRole('dialog', { name: 'Columns' });
  };

  const storedLayout = (): unknown => JSON.parse(sessionStorage.getItem(FILTERS_STORAGE_KEY) ?? '{}').layout;

  beforeEach(() => {
    searchBillingClaimsMock.mockReset();
    searchBillingClaimsMock.mockResolvedValue({ claims: [], total: 0 });
    exportBillingClaimsMock.mockReset();
    pollExportTaskMock.mockReset();
    enqueueSnackbarMock.mockReset();
  });

  it('shows the columns chosen in the dialog, and keeps the choice for the session', async () => {
    renderList();
    expect(await screen.findByRole('columnheader', { name: 'Payer ID' })).toBeInTheDocument();
    expect(headers()).not.toContain('Claim ID');

    const dialog = await openColumns();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Claim ID' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Payer ID' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Columns' })).not.toBeInTheDocument());
    expect(headers()).toContain('Claim ID');
    expect(headers()).not.toContain('Payer ID');
    await waitFor(() => expect(storedLayout()).toEqual({ columnVisibility: { claimId: true, payerId: false } }));
  });

  it('leaves the columns alone when the dialog is cancelled, and starts over the next time', async () => {
    renderList();

    let dialog = await openColumns();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Payer ID' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Columns' })).not.toBeInTheDocument());
    expect(headers()).toContain('Payer ID');
    dialog = await openColumns();
    expect(within(dialog).getByRole('checkbox', { name: 'Payer ID' })).toBeChecked();
  });

  it('restores the columns chosen earlier in the session, and exports exactly the columns on screen', async () => {
    sessionStorage.setItem(
      FILTERS_STORAGE_KEY,
      storedView({ columnOrder: ['billed', 'patientName'], columnVisibility: { claimId: true, payerId: false } })
    );
    exportBillingClaimsMock.mockResolvedValue({ taskId: 'task-1' });
    pollExportTaskMock.mockResolvedValue({ status: 'failed', error: 'Export failed' });
    renderList();

    await waitFor(() => expect(headers().slice(0, 3)).toEqual(['Billed', 'Patient Name', 'Claim ID']));
    expect(headers()).not.toContain('Payer ID');

    fireEvent.click(screen.getByRole('button', { name: 'Export' }));

    await waitFor(() => expect(exportBillingClaimsMock).toHaveBeenCalled());
    const columns: ClaimsListColumnId[] = exportBillingClaimsMock.mock.calls[0][1].columns;
    expect(columns.map((id) => CLAIMS_LIST_COLUMNS_BY_ID[id].label)).toEqual(headers());
  });

  it('stops sorting by a column once the list no longer shows it', async () => {
    sessionStorage.setItem(FILTERS_STORAGE_KEY, storedView({ sort: { field: 'billed', direction: 'desc' } }));
    renderList();
    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenCalledWith(
        {},
        expect.objectContaining({ sort: { field: 'billed', direction: 'desc' } })
      )
    );
    const searches = searchBillingClaimsMock.mock.calls.length;

    let dialog = await openColumns();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Payer ID' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    // Hiding a column the list isn't sorted by keeps the sort, and doesn't search again.
    await waitFor(() => expect(storedLayout()).toEqual(expect.objectContaining({ sort: expect.anything() })));
    expect(searchBillingClaimsMock).toHaveBeenCalledTimes(searches);

    dialog = await openColumns();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Billed' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

    await waitFor(() => expect(searchBillingClaimsMock).toHaveBeenCalledTimes(searches + 1));
    expect(searchBillingClaimsMock.mock.lastCall?.[1]).not.toHaveProperty('sort');
    expect(searchBillingClaimsMock.mock.lastCall?.[1]).toMatchObject({ offset: 0 });
    await waitFor(() => expect(storedLayout()).toEqual({ columnVisibility: { payerId: false, billed: false } }));
  });

  it('starts unsorted when the kept layout sorts by a column it hides', async () => {
    sessionStorage.setItem(
      FILTERS_STORAGE_KEY,
      storedView({ columnVisibility: { billed: false }, sort: { field: 'billed', direction: 'desc' } })
    );
    renderList();

    await waitFor(() => expect(searchBillingClaimsMock).toHaveBeenCalled());
    expect(searchBillingClaimsMock.mock.calls.every((call) => !('sort' in call[1]))).toBe(true);
    await waitFor(() => expect(storedLayout()).toEqual({ columnVisibility: { billed: false } }));
  });

  it('falls back to the default layout when the kept one does not read back, keeping the filters', async () => {
    sessionStorage.setItem(
      FILTERS_STORAGE_KEY,
      JSON.stringify({
        ...JSON.parse(storedView({ columnVisibility: { claimId: 'yes' }, sort: { field: 'patientName' } })),
        searchText: 'Smith',
      })
    );
    renderList();

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenCalledWith({}, expect.objectContaining({ searchText: 'Smith' }))
    );
    expect(headers()).not.toContain('Claim ID');
    expect(searchBillingClaimsMock.mock.lastCall?.[1]).not.toHaveProperty('sort');

    // Applying the columns with no usable sort doesn't break the list.
    const dialog = await openColumns();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Columns' })).not.toBeInTheDocument());
  });
});

describe('ClaimsList — service filter', () => {
  beforeEach(() => {
    searchBillingClaimsMock.mockReset();
    searchBillingClaimsMock.mockResolvedValue({ claims: [], total: 0 });
    // Like search-billing-services: the whole registry with no name, else an exact code match only.
    const services = [{ name: 'urgent-care' }, { name: 'workers-comp' }];
    searchBillingServicesMock.mockReset();
    searchBillingServicesMock.mockImplementation((_client: unknown, params: { name?: string }) =>
      Promise.resolve({ services: params.name ? services.filter((s) => s.name === params.name) : services })
    );
  });

  it('finds a service by typing part of its name, and filters claims by its code', async () => {
    const user = userEvent.setup();
    renderList();
    const input = await screen.findByRole('combobox', { name: 'Service' });

    await user.type(input, 'work');
    const option = await screen.findByRole('option', { name: 'Workers Comp' }, { timeout: 5000 });
    expect(screen.queryByRole('option', { name: 'Urgent Care' })).not.toBeInTheDocument();
    await user.click(option);

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ service: ['workers-comp'] })
      )
    );
    await waitFor(() => {
      const stored = JSON.parse(sessionStorage.getItem(FILTERS_STORAGE_KEY) ?? '{}');
      expect(stored.selectedServices).toEqual([{ name: 'workers-comp' }]);
    });
  });
  it('retries loading the services when the filter opens after a failed load', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      searchBillingServicesMock.mockRejectedValueOnce(new Error('services unavailable'));
      renderList();
      const input = await screen.findByRole('combobox', { name: 'Service' });
      await waitFor(() => expect(consoleError).toHaveBeenCalledWith('Failed to load services:', expect.any(Error)));

      fireEvent.mouseDown(input);
      expect(await screen.findByRole('option', { name: 'Workers Comp' })).toBeInTheDocument();
      expect(searchBillingServicesMock).toHaveBeenCalledTimes(2);
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe('ClaimsList — non-insurance organization filter', () => {
  beforeEach(() => {
    searchBillingClaimsMock.mockReset();
    searchBillingNonInsuranceOrgsMock.mockReset();
    searchBillingNonInsuranceOrgsMock.mockResolvedValue({ organizations: [] });
  });

  it('filters claims by the selected non-insurance organization', async () => {
    const NIO_ID = '5b0261af-71c6-4f7e-9a51-e0d16a468980';
    searchBillingClaimsMock.mockResolvedValue({ claims: [], total: 0 });
    searchBillingNonInsuranceOrgsMock.mockResolvedValue({
      organizations: [{ id: NIO_ID, name: 'FedEx', employer: true, active: true, contacts: [], covers: [] }],
    });
    renderList();

    const input = await screen.findByLabelText('Non-insurance Organization');
    fireEvent.mouseDown(input);
    // Generous timeout: the option waits on a 300ms-debounced fetch, slow enough to flake at 1s.
    fireEvent.click(await screen.findByRole('option', { name: 'FedEx' }, { timeout: 5000 }));

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ nonInsurancePayerId: [NIO_ID] })
      )
    );
  });

  it('filters claims by several non-insurance organizations at once', async () => {
    const FEDEX_ID = '5b0261af-71c6-4f7e-9a51-e0d16a468980';
    const UPS_ID = '7c1372b0-82d7-4a8f-8b62-f1e27b579a91';
    searchBillingClaimsMock.mockResolvedValue({ claims: [], total: 0 });
    searchBillingNonInsuranceOrgsMock.mockResolvedValue({
      organizations: [
        { id: FEDEX_ID, name: 'FedEx', employer: true, active: true, contacts: [], covers: [] },
        { id: UPS_ID, name: 'UPS', employer: true, active: true, contacts: [], covers: [] },
      ],
    });
    renderList();

    const input = await screen.findByLabelText('Non-insurance Organization');
    fireEvent.mouseDown(input);
    fireEvent.click(await screen.findByRole('option', { name: 'FedEx' }, { timeout: 5000 }));
    // The list stays open after a pick, so a second option can be chosen right away.
    fireEvent.click(await screen.findByRole('option', { name: 'UPS' }, { timeout: 5000 }));

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ nonInsurancePayerId: [FEDEX_ID, UPS_ID] })
      )
    );
  });
});

describe('ClaimsList — sorting', () => {
  beforeEach(() => {
    searchBillingClaimsMock.mockReset();
    searchBillingClaimsMock.mockResolvedValue({ claims: [], total: 0 });
  });

  it('searches in the chosen order from the first page, and remembers it for the next visit', async () => {
    renderList();
    await waitFor(() => expect(searchBillingClaimsMock).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'sort by billed' }));

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenLastCalledWith(
        {},
        expect.objectContaining({ sort: { field: 'billed', direction: 'desc' }, offset: 0 })
      )
    );
    await waitFor(() => {
      const stored = JSON.parse(sessionStorage.getItem(FILTERS_STORAGE_KEY) ?? '{}');
      expect(stored.layout).toEqual({ sort: { field: 'billed', direction: 'desc' } });
    });
  });
});

describe('ClaimsList — tag filter', () => {
  beforeEach(() => {
    searchBillingClaimsMock.mockReset();
    searchBillingClaimsMock.mockResolvedValue({ claims: [], total: 0 });
    searchBillingTagsMock.mockResolvedValue({
      tags: [
        { id: 't-1', name: 'needs-review' },
        { id: 't-2', name: 'urgent' },
        { id: 't-3', name: 'on-hold' },
      ],
    });
  });

  afterEach(() => {
    searchBillingTagsMock.mockResolvedValue({ tags: [] });
  });

  it('searches for claims with some tags and without others', async () => {
    const user = userEvent.setup();
    renderList();

    const tagsField = await screen.findByLabelText('Tags');
    await waitFor(() => expect(tagsField).not.toBeDisabled());
    await user.click(tagsField);

    await user.click(await screen.findByLabelText('Include'));
    await user.click(await screen.findByRole('option', { name: 'needs-review' }));
    await user.click(screen.getByLabelText('Exclude'));
    // A tag already included isn't offered for exclusion.
    expect(screen.queryByRole('option', { name: 'needs-review' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: 'on-hold' }));

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenLastCalledWith(
        {},
        expect.objectContaining({ tag: ['needs-review'], excludeTag: ['on-hold'] })
      )
    );
    expect(searchBillingClaimsMock.mock.lastCall?.[1]).not.toHaveProperty('tagMatch');
    expect(tagsField).toHaveValue('needs-review; not on-hold');
  });

  it('restores kept include, all-match and exclude tag filters', async () => {
    sessionStorage.setItem(
      FILTERS_STORAGE_KEY,
      JSON.stringify({
        searchText: '',
        arStageFilter: [],
        statusFilter: [],
        tagFilter: ['needs-review', 'urgent'],
        tagMatch: 'all',
        excludeTagFilter: ['on-hold'],
        createdFrom: '',
        createdTo: '',
        serviceDateFrom: '',
        serviceDateTo: '',
        selectedPayers: [],
        selectedPatients: [],
        typeFilter: [],
        selectedServices: [],
        paginationModel: { page: 0, pageSize: 25 },
      })
    );

    renderList();

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenCalledWith(
        {},
        expect.objectContaining({ tag: ['needs-review', 'urgent'], tagMatch: 'all', excludeTag: ['on-hold'] })
      )
    );
    expect(await screen.findByLabelText('Tags')).toHaveValue('needs-review and urgent; not on-hold');
  });
});

describe('ClaimsList — service line filter', () => {
  beforeEach(() => {
    searchBillingClaimsMock.mockReset();
    searchBillingClaimsMock.mockResolvedValue({ claims: [], total: 0 });
  });

  it('searches for claims by CPT code, modifier and place of service', async () => {
    const user = userEvent.setup();
    renderList();

    const linesField = await screen.findByLabelText('Service Lines');
    await user.click(linesField);

    await user.type(await screen.findByLabelText('CPT / HCPCS codes'), '99213{Enter}');
    await user.type(screen.getByLabelText('Modifiers'), '25{Enter}');
    await user.click(screen.getByLabelText('Places of service'));
    await user.click(await screen.findByRole('option', { name: /^11 - / }));

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenLastCalledWith(
        {},
        expect.objectContaining({ cptCode: ['99213'], modifier: ['25'], placeOfService: ['11'] })
      )
    );
    expect(linesField).toHaveValue('CPT 99213; Mod 25; POS 11');
  });

  it('keeps the newest CPT suggestions when an older lookup answers last', async () => {
    let answerOlder: (value: { codes: { code: string; display: string }[] }) => void = () => undefined;
    searchBillingProcedureCodesMock
      .mockImplementationOnce(() => new Promise((resolve) => (answerOlder = resolve)))
      .mockResolvedValueOnce({ codes: [{ code: '99214', display: 'Office visit, moderate' }] });
    const user = userEvent.setup();
    renderList();

    await user.click(await screen.findByLabelText('Service Lines'));
    const cptInput = await screen.findByLabelText('CPT / HCPCS codes');
    await user.type(cptInput, '992');
    await waitFor(() => expect(searchBillingProcedureCodesMock).toHaveBeenCalledWith({}, { query: '992' }));
    await user.type(cptInput, '14');
    expect(await screen.findByRole('option', { name: /99214/ })).toBeInTheDocument();

    await act(async () => answerOlder({ codes: [{ code: '99213', display: 'Office visit, low' }] }));

    expect(screen.getByRole('option', { name: /99214/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /99213/ })).not.toBeInTheDocument();
  });

  it('restores kept service line filters', async () => {
    sessionStorage.setItem(
      FILTERS_STORAGE_KEY,
      JSON.stringify({
        searchText: '',
        arStageFilter: [],
        statusFilter: [],
        tagFilter: [],
        createdFrom: '',
        createdTo: '',
        serviceDateFrom: '',
        serviceDateTo: '',
        selectedPayers: [],
        selectedPatients: [],
        typeFilter: [],
        selectedServices: [],
        cptCodeFilter: ['99213', '99214'],
        modifierFilter: ['25'],
        placeOfServiceFilter: ['20'],
        paginationModel: { page: 0, pageSize: 25 },
      })
    );

    renderList();

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenCalledWith(
        {},
        expect.objectContaining({ cptCode: ['99213', '99214'], modifier: ['25'], placeOfService: ['20'] })
      )
    );
    expect(await screen.findByLabelText('Service Lines')).toHaveValue('CPT 99213, 99214; Mod 25; POS 20');
  });
});

describe('ClaimsList — plan type filter', () => {
  beforeEach(() => {
    searchBillingClaimsMock.mockReset();
    searchBillingClaimsMock.mockResolvedValue({ claims: [], total: 0 });
  });

  it('searches for claims by the plan type of their primary coverage', async () => {
    const user = userEvent.setup();
    renderList();

    await user.click(await screen.findByLabelText('Plan Type'));
    await user.click(await screen.findByRole('option', { name: 'PPO' }));
    await user.click(await screen.findByRole('option', { name: 'Medicaid' }));

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenLastCalledWith({}, expect.objectContaining({ planType: ['12', 'MC'] }))
    );
  });

  it('restores a kept plan type filter', async () => {
    sessionStorage.setItem(
      FILTERS_STORAGE_KEY,
      JSON.stringify({
        searchText: '',
        arStageFilter: [],
        statusFilter: [],
        tagFilter: [],
        planTypeFilter: ['HM'],
        createdFrom: '',
        createdTo: '',
        serviceDateFrom: '',
        serviceDateTo: '',
        selectedPayers: [],
        selectedPatients: [],
        typeFilter: [],
        selectedServices: [],
        paginationModel: { page: 0, pageSize: 25 },
      })
    );

    renderList();

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenCalledWith({}, expect.objectContaining({ planType: ['HM'] }))
    );
    expect(await screen.findByText('HMO')).toBeInTheDocument();
  });
});
