import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { UserEvent } from '@testing-library/user-event';
import { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { BillingClaimItem } from 'utils/lib/types/data/billing/billing.types';
import { AR_STAGE, emptyClaimStatusValues } from 'utils/lib/types/data/billing/claim-status';
import { CLAIMS_LIST_COLUMNS_BY_ID, ClaimsListColumnId } from 'utils/lib/types/data/billing/claims-list-columns';
import { shownClaimsListColumnIds } from 'utils/lib/types/data/billing/claims-list-view.schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ClaimsList, { ClaimsListView } from '../../src/pages/ClaimsList';
import { findRowCheckboxFor, rowCheckboxFor, sortButton } from './dataTableQueries';

const {
  searchBillingClaimsMock,
  runBillingRulesEngineMock,
  exportBillingClaimsMock,
  getBillingClaimsExportStatusMock,
  searchBillingNonInsuranceOrgsMock,
  pollExportTaskMock,
  downloadTextFileMock,
  searchBillingPatientsMock,
  searchBillingPayersMock,
  searchBillingProvidersMock,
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
  searchBillingPayersMock: vi.fn().mockResolvedValue({ payers: [] }),
  searchBillingProvidersMock: vi.fn().mockResolvedValue({ providers: [] }),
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
  searchBillingPayers: searchBillingPayersMock,
  searchBillingCustomInsuranceOrgs: vi.fn().mockResolvedValue({ organizations: [] }),
  searchBillingProviders: searchBillingProvidersMock,
  searchBillingServiceFacilities: vi.fn().mockResolvedValue({ facilities: [] }),
  searchBillingDiagnosisCodes: vi.fn().mockResolvedValue({ codes: [] }),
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

function renderList(list: ReactNode = <ClaimsList />): void {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{list}</MemoryRouter>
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

const storedView = (view: object = {}): string =>
  JSON.stringify({ searchText: '', filterBar: [], paginationModel: { page: 0, pageSize: 25 }, ...view });

const readStored = (): Record<string, unknown> => JSON.parse(sessionStorage.getItem(FILTERS_STORAGE_KEY) ?? '{}');

// The filter bar's chips read "<Filter>: All" until set, then "<Filter> <condition> <values>".
const chipTexts = (): string[] => screen.getAllByTestId(/^filter-chip-/).map((chip) => chip.textContent ?? '');

const openFilter = async (field: string): Promise<void> => {
  fireEvent.click(await screen.findByTestId(`filter-chip-${field}`));
  await screen.findByRole('button', { name: 'Apply' });
};

// Adds a filter from the picker, which opens its editor.
const addFilter = async (user: UserEvent, label: string): Promise<void> => {
  await user.click(await screen.findByTestId('add-filter'));
  // The option also says when the filter is on the bar already ("Billed on bar").
  await user.click(await screen.findByRole('option', { name: (name) => name.replace(/ ?on bar.*$/, '') === label }));
  await screen.findByRole('button', { name: 'Apply' });
};

const applyFilter = (user: UserEvent): Promise<void> => user.click(screen.getByRole('button', { name: 'Apply' }));

const expectLastSearch = (filters: unknown[]): Promise<void> =>
  waitFor(() => expect(searchBillingClaimsMock).toHaveBeenLastCalledWith({}, expect.objectContaining({ filters })));

// Generous timeout: the options wait on a 300ms debounce, slow enough to flake at 1s.
const findOption = (name: string | RegExp): Promise<HTMLElement> =>
  screen.findByRole('option', { name }, { timeout: 5000 });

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

    const insurable = await findRowCheckboxFor('Insurable Patient');
    const selfPay = rowCheckboxFor('Self-Pay Patient');
    const adjudicated = rowCheckboxFor('Adjudicated');
    expect(insurable).toBeEnabled();
    expect(selfPay).toBeEnabled();
    expect(adjudicated).toBeEnabled();
    // A row no engine applies to (Patient AR with coverage) stays unselectable.
    expect(rowCheckboxFor('Covered Patient AR')).toBeDisabled();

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

    fireEvent.click(await findRowCheckboxFor('Insurable Patient'));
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

    fireEvent.click(await findRowCheckboxFor('Insurable Patient'));
    expect(await screen.findByRole('button', { name: 'Run Rules (1)' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Go to next page' }));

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

    fireEvent.click(await findRowCheckboxFor('New Patient'));
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    const sendInvoice = screen.getByRole('menuitem', { name: 'Send Patient Invoice' });
    expect(sendInvoice).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(rowCheckboxFor('Ready Patient'));
    expect(sendInvoice).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(rowCheckboxFor('New Patient'));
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

    const first = await findRowCheckboxFor('First Patient');
    fireEvent.click(first);
    const second = rowCheckboxFor('Second Patient');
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

    const first = await findRowCheckboxFor('First Patient');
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

    const first = await findRowCheckboxFor('First Patient');
    fireEvent.click(first);
    const second = rowCheckboxFor('Second Patient');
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

    const first = await findRowCheckboxFor('First Patient');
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

    const first = await findRowCheckboxFor('First Patient');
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

    const first = await findRowCheckboxFor('First Patient');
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
        { searchText: 'Smith', filters: [], columns: shownClaimsListColumnIds({}) }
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

    fireEvent.click(screen.getByRole('button', { name: 'Go to next page' }));

    await waitFor(() => expect(screen.queryByText(INCOMPLETE_WARNING)).not.toBeInTheDocument());
  });
});

describe('ClaimsList — persisted filters', () => {
  beforeEach(() => {
    searchBillingClaimsMock.mockReset();
    searchBillingClaimsMock.mockResolvedValue({ claims: [], total: 0 });
  });

  it('restores the bar saved from a previous visit, unset chips included, and searches with it right away', async () => {
    const payer = { field: 'payer', op: 'noneOf', values: [{ id: 'PAY1', label: 'Acme Payer' }] };
    const billed = { field: 'billed', op: 'gte', value: 100 };
    sessionStorage.setItem(
      FILTERS_STORAGE_KEY,
      storedView({
        searchText: 'Jones',
        filterBar: [
          { field: 'payer', condition: payer },
          { field: 'tag', condition: null },
          { field: 'billed', condition: billed },
        ],
        paginationModel: { page: 2, pageSize: 50 },
      })
    );

    renderList();

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenCalledWith(
        {},
        { searchText: 'Jones', filters: [payer, billed], pageSize: 50, offset: 100 }
      )
    );
    expect(await screen.findByPlaceholderText(/Search by patient name/)).toHaveValue('Jones');
    expect(chipTexts()).toEqual(['Payer does not include Acme Payer', 'Tags: All', 'Billed ≥ $100']);
  });

  it('ignores filters saved in the shape the old filter bar used', async () => {
    sessionStorage.setItem(
      FILTERS_STORAGE_KEY,
      JSON.stringify({ searchText: 'Jones', arStageFilter: ['patient-ar'], paginationModel: { page: 2, pageSize: 50 } })
    );

    renderList();

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenCalledWith({}, { filters: [], pageSize: 25, offset: 0 })
    );
    expect(await screen.findByPlaceholderText(/Search by patient name/)).toHaveValue('');
  });

  it("saves the search text to sessionStorage as it's changed", async () => {
    renderList();

    fireEvent.change(await screen.findByPlaceholderText(/Search by patient name/), { target: { value: 'Smith' } });

    await waitFor(() => expect(readStored().searchText).toBe('Smith'));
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
    const user = userEvent.setup();
    renderList();

    await addFilter(user, 'Patient');
    await user.click(await findOption('Jones, Alex'));
    await applyFilter(user);

    const condition = { field: 'patient', op: 'anyOf', values: [{ id: 'patient-1', label: 'Jones, Alex' }] };
    await expectLastSearch([condition]);
    await waitFor(() => expect(readStored().filterBar).toContainEqual({ field: 'patient', condition }));
  });
});

describe('ClaimsList — columns', () => {
  // the column headers' labels, left to right, without the row-selection column's empty header
  const headers = (): string[] =>
    screen
      .getAllByRole('columnheader')
      .map((header) => header.textContent ?? '')
      .filter(Boolean);

  const openColumns = async (): Promise<HTMLElement> => {
    fireEvent.click(await screen.findByRole('button', { name: 'Columns' }));
    return screen.findByRole('dialog', { name: 'Columns' });
  };

  const storedLayout = (): unknown => readStored().layout;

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
      storedView({
        layout: { columnOrder: ['billed', 'patientName'], columnVisibility: { claimId: true, payerId: false } },
      })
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
    sessionStorage.setItem(
      FILTERS_STORAGE_KEY,
      storedView({ layout: { sort: { field: 'billed', direction: 'desc' } } })
    );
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
      storedView({ layout: { columnVisibility: { billed: false }, sort: { field: 'billed', direction: 'desc' } } })
    );
    renderList();

    await waitFor(() => expect(searchBillingClaimsMock).toHaveBeenCalled());
    expect(searchBillingClaimsMock.mock.calls.every((call) => !('sort' in call[1]))).toBe(true);
    await waitFor(() => expect(storedLayout()).toEqual({ columnVisibility: { billed: false } }));
  });

  it('falls back to the default layout when the kept one does not read back, keeping the filters', async () => {
    sessionStorage.setItem(
      FILTERS_STORAGE_KEY,
      storedView({
        searchText: 'Smith',
        layout: { columnVisibility: { claimId: 'yes' }, sort: { field: 'patientName' } },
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

describe('ClaimsList — sorting', () => {
  beforeEach(() => {
    searchBillingClaimsMock.mockReset();
    searchBillingClaimsMock.mockResolvedValue({ claims: [], total: 0 });
  });

  it('searches in the chosen order from the first page, and remembers it for the next visit', async () => {
    renderList();
    await waitFor(() => expect(searchBillingClaimsMock).toHaveBeenCalled());

    // the first click sorts ascending, the second descending
    fireEvent.click(sortButton('Billed'));
    fireEvent.click(sortButton('Billed'));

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

describe('ClaimsList — filter bar', () => {
  beforeEach(() => {
    searchBillingClaimsMock.mockReset();
    searchBillingClaimsMock.mockResolvedValue({ claims: [], total: 0 });
  });

  it('starts with the default filters, none of them set', async () => {
    renderList();

    await expectLastSearch([]);
    expect(chipTexts()).toEqual(['AR Stage: All', 'Status: All', 'Service: All', 'Service Date: All', 'Payer: All']);
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
  });

  it('searches once per applied edit, not per choice', async () => {
    const user = userEvent.setup();
    renderList();
    await expectLastSearch([]);
    const searches = searchBillingClaimsMock.mock.calls.length;

    await openFilter('arStage');
    await user.click(screen.getByRole('option', { name: 'Patient AR' }));
    await user.click(screen.getByRole('option', { name: 'Insurance Payer AR' }));
    expect(searchBillingClaimsMock).toHaveBeenCalledTimes(searches);
    await applyFilter(user);

    await expectLastSearch([
      {
        field: 'arStage',
        op: 'anyOf',
        values: [
          { id: AR_STAGE.patient, label: 'Patient AR' },
          { id: AR_STAGE.insurancePayer, label: 'Insurance Payer AR' },
        ],
      },
    ]);
    expect(searchBillingClaimsMock).toHaveBeenCalledTimes(searches + 1);
    expect(chipTexts()[0]).toBe('AR Stage includes any of Patient AR, Insurance Payer AR');
  });

  it('discards the edit on Escape', async () => {
    const user = userEvent.setup();
    renderList();
    await expectLastSearch([]);

    await openFilter('arStage');
    await user.click(screen.getByRole('option', { name: 'Patient AR' }));
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument());
    expect(chipTexts()[0]).toBe('AR Stage: All');
    expect(searchBillingClaimsMock).toHaveBeenCalledTimes(1);
  });

  it('offers "includes all of" only where a claim can have several values', async () => {
    const user = userEvent.setup();
    renderList();

    await openFilter('payer');
    expect(screen.getByRole('button', { name: 'does not include' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'includes all of' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument());

    await addFilter(user, 'Tags');
    expect(screen.getByRole('button', { name: 'includes all of' })).toBeInTheDocument();
  });

  it('takes the same filter twice, for a range of amounts', async () => {
    const user = userEvent.setup();
    renderList();

    await addFilter(user, 'Billed');
    await user.type(screen.getByRole('textbox', { name: 'Billed amount' }), '1,00{Enter}');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument());
    await addFilter(user, 'Billed');
    await user.click(screen.getByRole('button', { name: 'is less than' }));
    await user.type(screen.getByRole('textbox', { name: 'Billed amount' }), '500.50');
    await applyFilter(user);

    await expectLastSearch([
      { field: 'billed', op: 'gte', value: 100 },
      { field: 'billed', op: 'lt', value: 500.5 },
    ]);
    expect(chipTexts().slice(-2)).toEqual(['Billed ≥ $100', 'Billed < $500.50']);
  });

  it('finds payers by name on the server and filters by their payer id', async () => {
    searchBillingPayersMock.mockImplementation((_client: unknown, { name }: { name?: string }) =>
      Promise.resolve({ payers: name ? [{ id: 'org-1', name: 'Aetna', payerId: '60054' }] : [] })
    );
    const user = userEvent.setup();
    renderList();

    await openFilter('payer');
    await user.type(screen.getByRole('combobox', { name: 'Payer values' }), 'aet');
    await user.click(await findOption('Aetna (60054)'));
    await applyFilter(user);

    await expectLastSearch([{ field: 'payer', op: 'anyOf', values: [{ id: '60054', label: 'Aetna' }] }]);
  });

  it('does not let a payer be typed in, as the search needs one from the list', async () => {
    const user = userEvent.setup();
    renderList();

    await openFilter('payer');
    await user.type(screen.getByRole('combobox', { name: 'Payer values' }), 'nobody{Enter}');
    await applyFilter(user);

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument());
    expect(chipTexts()).toContain('Payer: All');
  });

  it('filters by a provider name, picked or typed', async () => {
    searchBillingProvidersMock.mockResolvedValue({
      providers: [{ id: 'pr-1', kind: 'individual', name: 'Smith, Ann' }],
    });
    const user = userEvent.setup();
    renderList();

    await addFilter(user, 'Rendering Provider');
    await user.click(await findOption('Smith, Ann'));
    await user.type(screen.getByRole('combobox', { name: 'Rendering Provider values' }), 'jon');
    await user.click(await findOption(/Add “jon”/));
    await applyFilter(user);

    // By name only: the claim holds its own copy of the provider.
    await expectLastSearch([
      { field: 'renderingProvider', op: 'anyOf', values: [{ label: 'Smith, Ann' }, { label: 'jon' }] },
    ]);
    expect(searchBillingProvidersMock).toHaveBeenCalledWith({}, { providerType: 'rendering' });
  });

  it('takes codes typed, pasted, and left in the box when Apply is clicked', async () => {
    const user = userEvent.setup();
    renderList();

    await addFilter(user, 'NDC Code');
    const input = screen.getByRole('combobox', { name: 'NDC Code values' });
    await user.type(input, '111{Enter}');
    await user.click(input);
    await user.paste('222, 333');
    await user.type(input, '444');
    await applyFilter(user);

    await expectLastSearch([
      {
        field: 'ndcCode',
        op: 'anyOf',
        values: ['111', '222', '333', '444'].map((code) => ({ id: code, label: code })),
      },
    ]);
    expect(chipTexts()).toContain('NDC Code includes any of 111, 222 +2');
  });

  it('suggests CPT codes, and takes the code typed over a longer match', async () => {
    searchBillingProcedureCodesMock.mockResolvedValue({
      codes: [
        { code: '99211', display: 'Office visit, minimal' },
        { code: '9921', display: 'Made-up code' },
      ],
    });
    const user = userEvent.setup();
    renderList();

    await addFilter(user, 'CPT/HCPCS Code');
    await user.type(screen.getByRole('combobox', { name: 'CPT/HCPCS Code values' }), '9921');
    await findOption('9921 — Made-up code');
    await user.keyboard('{Enter}');
    await applyFilter(user);

    await expectLastSearch([{ field: 'cptCode', op: 'anyOf', values: [{ id: '9921', label: '9921' }] }]);
  });

  it('finds a service by its displayed name and filters by its code, retrying a load that failed', async () => {
    searchBillingServicesMock
      .mockReset()
      .mockRejectedValueOnce(new Error('services unavailable'))
      .mockResolvedValue({ services: [{ name: 'urgent-care' }, { name: 'workers-comp' }] });
    const user = userEvent.setup();
    renderList();

    await openFilter('service');
    expect(await screen.findByText(/Couldn’t load the options/)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument());

    await openFilter('service');
    await user.type(screen.getByRole('combobox', { name: 'Service values' }), 'work');
    await user.click(await findOption('Workers Comp'));
    expect(screen.queryByRole('option', { name: 'Urgent Care' })).not.toBeInTheDocument();
    await applyFilter(user);

    await expectLastSearch([
      { field: 'service', op: 'anyOf', values: [{ id: 'workers-comp', label: 'Workers Comp' }] },
    ]);
  });

  it('adding and removing an unset filter does not search, removing a set one does', async () => {
    const user = userEvent.setup();
    const billed = { field: 'billed', condition: { field: 'billed', op: 'gte', value: 100 } };
    sessionStorage.setItem(FILTERS_STORAGE_KEY, storedView({ filterBar: [billed] }));
    renderList();
    await expectLastSearch([billed.condition]);

    await addFilter(user, 'Allowed');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument());
    await user.click(within(screen.getByTestId('filter-chip-allowed')).getByTestId('CancelIcon'));
    expect(screen.queryByTestId('filter-chip-allowed')).not.toBeInTheDocument();
    expect(searchBillingClaimsMock).toHaveBeenCalledTimes(1);

    await user.click(within(screen.getByTestId('filter-chip-billed')).getByTestId('CancelIcon'));
    await expectLastSearch([]);
  });

  it('clears the search text and every filter, keeping the chips', async () => {
    const user = userEvent.setup();
    sessionStorage.setItem(
      FILTERS_STORAGE_KEY,
      storedView({
        searchText: 'Jones',
        filterBar: [{ field: 'billed', condition: { field: 'billed', op: 'gte', value: 100 } }],
      })
    );
    renderList();

    await user.click(await screen.findByRole('button', { name: 'Clear filters' }));

    await waitFor(() =>
      expect(searchBillingClaimsMock).toHaveBeenLastCalledWith({}, { filters: [], pageSize: 25, offset: 0 })
    );
    expect(chipTexts()).toEqual(['Billed: All']);
    expect(screen.getByPlaceholderText(/Search by patient name/)).toHaveValue('');
  });

  it('keeps the latest search when an older one answers last', async () => {
    let answerOlder: (value: unknown) => void = () => undefined;
    searchBillingClaimsMock
      .mockReset()
      .mockImplementationOnce(() => new Promise((resolve) => (answerOlder = resolve)))
      .mockResolvedValue({ claims: [makeRow('c-new', 'Newer Patient', AR_STAGE.patient)], total: 1 });
    const user = userEvent.setup();
    renderList();

    await openFilter('arStage');
    await user.click(screen.getByRole('option', { name: 'Patient AR' }));
    await applyFilter(user);
    expect(await screen.findByText('Newer Patient')).toBeInTheDocument();
    await act(async () => answerOlder({ claims: [makeRow('c-old', 'Older Patient', AR_STAGE.patient)], total: 1 }));

    expect(screen.getByText('Newer Patient')).toBeInTheDocument();
    expect(screen.queryByText('Older Patient')).not.toBeInTheDocument();
  });

  it('takes an open-ended date range, and will not apply a backwards one', async () => {
    const user = userEvent.setup();
    sessionStorage.setItem(
      FILTERS_STORAGE_KEY,
      storedView({
        filterBar: [
          {
            field: 'serviceDate',
            condition: { field: 'serviceDate', op: 'between', from: '2026-02-10', to: '2026-02-20' },
          },
        ],
      })
    );
    renderList();
    expect(await screen.findByText('02/10/2026 – 02/20/2026')).toBeInTheDocument();

    await openFilter('serviceDate');
    fireEvent.change(screen.getByRole('textbox', { name: 'To' }), { target: { value: '02/01/2026' } });
    expect(screen.getByText('The To date is before the From date.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'To' }), { target: { value: '' } });
    await applyFilter(user);

    await expectLastSearch([{ field: 'serviceDate', op: 'between', from: '2026-02-10' }]);
    expect(chipTexts()).toEqual(['Service Date on or after 02/10/2026']);
  });

  it('chooses which filters are shown, dropping the ones unchecked', async () => {
    const user = userEvent.setup();
    const payer = { field: 'payer', op: 'anyOf', values: [{ id: 'PAY1', label: 'Acme Payer' }] };
    sessionStorage.setItem(FILTERS_STORAGE_KEY, storedView({ filterBar: [{ field: 'payer', condition: payer }] }));
    renderList();

    await user.click(await screen.findByRole('button', { name: 'Choose filters shown' }));
    const dialog = await screen.findByRole('dialog', { name: /Filters shown/ });
    await user.click(within(dialog).getByTestId('manage-filter-payer'));
    expect(within(dialog).getByText('Removes: includes any of Acme Payer')).toBeInTheDocument();
    await user.click(within(dialog).getByTestId('manage-filter-modifier'));
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));

    await expectLastSearch([]);
    expect(chipTexts()).toEqual(['Modifier: All']);
  });

  // Place of service isn't offered as a filter, so one kept on an old view is left out.
  it('opens a view saved with the old filters as chips, beside the default ones', async () => {
    renderList(
      <ClaimsListView
        initialFilters={{
          arStage: [AR_STAGE.patient],
          tag: ['a', 'b'],
          tagMatch: 'all',
          excludeTag: ['x'],
          service: ['urgent-care'],
          planType: ['12'],
          placeOfService: ['11'],
          payers: [{ id: 'org-1', name: 'Aetna', payerId: '60054' }],
        }}
      />
    );

    await waitFor(() => expect(searchBillingClaimsMock).toHaveBeenCalled());
    expect(chipTexts()).toEqual([
      'AR Stage includes any of Patient AR',
      'Status: All',
      'Service includes any of Urgent Care',
      'Service Date: All',
      'Payer includes any of Aetna',
      'Tags includes all of a, b',
      'Tags does not include x',
      'Insurance Type includes any of PPO',
    ]);
  });
});
