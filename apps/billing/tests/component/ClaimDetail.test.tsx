import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  BillingCoverageOption,
  ClaimDetailResponse,
  ClaimInsurancePayment,
  ClaimRemit,
  EraRemitServiceLine,
} from 'utils/lib/types/data/billing/billing.types';
import { AR_STAGE, emptyClaimStatusValues } from 'utils/lib/types/data/billing/claim-status';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PROVISIONAL_BALANCE_HINT, UNDETERMINED_PATIENT_RESP_HINT } from '../../src/constants/claimStatus';
import ClaimDetail, { InsuranceSection } from '../../src/pages/ClaimDetail';

const {
  getBillingClaimDetailMock,
  getBillingCoverageMock,
  getBillingProviderMock,
  updateBillingProviderMock,
  createBillingProviderMock,
  runBillingRulesEngineMock,
  getBillingClaimHistoryMock,
  addBillingClaimNoteMock,
  createTimelyFilingReportMock,
  downloadBase64FileMock,
  searchBillingNonInsuranceOrgsMock,
  updateBillingResourceMock,
  oystehrZambdaStub,
} = vi.hoisted(() => ({
  getBillingClaimDetailMock: vi.fn(),
  getBillingCoverageMock: vi.fn(),
  getBillingProviderMock: vi.fn(),
  updateBillingProviderMock: vi.fn(),
  createBillingProviderMock: vi.fn(),
  runBillingRulesEngineMock: vi.fn(),
  getBillingClaimHistoryMock: vi.fn(),
  addBillingClaimNoteMock: vi.fn(),
  createTimelyFilingReportMock: vi.fn(),
  downloadBase64FileMock: vi.fn(),
  searchBillingNonInsuranceOrgsMock: vi.fn(),
  updateBillingResourceMock: vi.fn(),
  oystehrZambdaStub: {},
}));

vi.mock('../../src/api/api', () => ({
  getBillingClaimDetail: getBillingClaimDetailMock,
  getBillingCoverage: getBillingCoverageMock,
  getBillingProvider: getBillingProviderMock,
  updateBillingProvider: updateBillingProviderMock,
  createBillingProvider: createBillingProviderMock,
  runBillingRulesEngine: runBillingRulesEngineMock,
  getBillingClaimHistory: getBillingClaimHistoryMock,
  addBillingClaimNote: addBillingClaimNoteMock,
  createTimelyFilingReport: createTimelyFilingReportMock,
  getPatientCoverages: vi.fn(),
  searchBillingLocations: vi.fn(),
  searchBillingNonInsuranceOrgs: searchBillingNonInsuranceOrgsMock,
  searchBillingPayers: vi.fn(),
  searchBillingProviders: vi.fn(),
  searchBillingTags: vi.fn().mockResolvedValue({ tags: [] }),
  tagBillingClaim: vi.fn(),
  updateBillingResource: updateBillingResourceMock,
}));

// jsdom has no URL.createObjectURL, so the download itself is stubbed and asserted on.
vi.mock('../../src/utils/downloadFile', () => ({
  downloadBase64File: downloadBase64FileMock,
  downloadTextFile: vi.fn(),
}));

vi.mock('../../src/hooks/useAppClients', () => ({
  useApiClients: () => ({
    oystehrZambda: oystehrZambdaStub,
  }),
}));
vi.mock('../../src/hooks/useInvoicingInBillingApp', () => ({ useInvoicingInBillingApp: () => false }));

const { enqueueSnackbarMock } = vi.hoisted(() => ({ enqueueSnackbarMock: vi.fn() }));

vi.mock('notistack', () => ({
  enqueueSnackbar: enqueueSnackbarMock,
  SnackbarProvider: ({ children }: { children?: ReactNode }) => children ?? null,
}));

const emptyAddressParts = {
  line1: '',
  line2: '',
  city: '',
  state: '',
  postalCode: '',
};

export const makeClaim = (arStage: string): ClaimDetailResponse => ({
  id: 'claim-1',
  encounterId: '',
  appointmentId: '',
  type: 'professional',
  status: '',
  statuses: {
    ...emptyClaimStatusValues(),
    arStage,
  },
  created: '2026-01-01',
  dos: '2026-01-01',
  patientName: 'Jane Doe',
  patientDob: '1990-01-01',
  patientGender: 'female',
  patientId: 'patient-1',
  patientOriginalId: 'patient-orig-1',
  patientClinicalId: 'patient-clinical-1',
  patientFriendlyId: 'PID-1',
  patientAddress: '',
  patientAddressParts: emptyAddressParts,
  coverageFhirId: '',
  payorFhirId: '',
  payerName: '',
  payerId: '',
  memberId: '',
  subscriberId: '',
  planType: '',
  relationship: 'Self',
  policyHolder: null,
  responsibleParty: '',
  secondaryCoverageFhirId: '',
  secondaryPayerName: '',
  secondaryPayerId: '',
  secondaryMemberId: '',
  tertiaryCoverageFhirId: '',
  tertiaryPayerName: '',
  tertiaryPayerId: '',
  tertiaryMemberId: '',
  quaternaryCoverageFhirId: '',
  quaternaryPayerName: '',
  quaternaryPayerId: '',
  quaternaryMemberId: '',
  nonInsurancePayerFhirId: '',
  nonInsurancePayerName: '',
  renderingProviderId: '',
  renderingProviderType: '',
  renderingProvider: '',
  renderingNpi: '',
  renderingTaxonomy: '',
  otherProviderId: '',
  otherProviderType: '',
  otherProviderRole: '',
  otherProviderName: '',
  otherProviderNpi: '',
  billingProviderFhirId: '',
  billingProviderType: '',
  billingProvider: '',
  billingNpi: '',
  billingTin: '',
  billingTaxonomy: '',
  facilityFhirId: '',
  serviceFacility: '',
  serviceFacilityId: '',
  serviceFacilityAddress: '',
  serviceFacilityAddressParts: emptyAddressParts,
  serviceFacilityNpi: '',
  diagnoses: [],
  serviceLines: [],
  billed: 0,
  allowed: 0,
  insurancePaid: 0,
  patientResp: null,
  patientPaid: 0,
  nioPaid: 0,
  writeOffsTotal: 0,
  balance: 0,
  adjudicated: false,
  firstSubmittedDate: '',
  remits: [],
  insurancePayments: [],
  patientPayments: [],
  nioPayments: [],
  writeOffs: [],
  invoices: [],
  otherClaims: [],
  tags: [],
  pcn: '',
  billType: '',
  patientDischargeStatusCode: '',
  admissionType: '',
  admissionSource: '',
  admissionDate: '',
  dischargeDate: '',
  accidentType: [],
  accidentState: '',
  accidentDate: '',
  attachments: [],
});

const makeRemit = (overrides: Partial<ClaimRemit>): ClaimRemit => ({
  claimResponseId: 'cr-1',
  date: '2026-07-08T18:20:39.029Z',
  payerName: 'Test Payer',
  eraStatusCode: '1',
  allowed: 80,
  paid: 60,
  patientResp: 20,
  adjustments: [],
  paymentReconciliationId: '',
  checkNumber: '',
  checkDate: '',
  serviceLines: [],
  ...overrides,
});

const makeRemitLine = (overrides: Partial<EraRemitServiceLine>): EraRemitServiceLine => ({
  itemSequence: 1,
  claimItemSequence: 1,
  isClaimLevel: false,
  cptCode: '',
  modifiers: [],
  units: 1,
  serviceDate: '2026-08-14',
  billed: null,
  allowed: null,
  paid: 0,
  deductible: 0,
  coinsurance: 0,
  copay: 0,
  adjustments: [],
  remarkCodes: [],
  ...overrides,
});

const makePayment = (overrides: Partial<ClaimInsurancePayment>): ClaimInsurancePayment => ({
  paymentReconciliationId: 'payment-reconciliation-1',
  checkNumber: 'ERA0000000001',
  remitDate: '2026-07-07T10:00:00Z',
  checkDate: '2026-07-08',
  paymentAmount: 350,
  payerName: 'CIGNA',
  payerClaimControlNumber: '',
  ...overrides,
});

const cellTexts = (row: HTMLElement | null): (string | null)[] => {
  expect(row).not.toBeNull();
  return within(row as HTMLElement)
    .getAllByRole('cell')
    .map((cell) => cell.textContent);
};

function renderDetail(): void {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/claims/claim-1']}>
        <Routes>
          <Route path="/claims/:id" element={<ClaimDetail />} />
          <Route path="/eras/:id" element={<div>ERA page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('ClaimDetail — payer links', () => {
  it.each([
    ['primary', '60054', '60054', '/insurance-organizations/rcm/60054'],
    ['secondary', 'OTR-ACME', 'org-1', '/insurance-organizations/org-1'],
    ['primary', '', '', undefined],
    ['secondary', 'OTR-ACME', '', undefined],
  ] as const)(
    'links %s payer %s only when its identity is available',
    async (coverageType, payorId, payorFhirId, href) => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
          },
        },
      });
      getBillingCoverageMock.mockResolvedValue({
        id: 'coverage-1',
        status: 'active',
        subscriberId: 'member-1',
        payorName: 'Selected Payer',
        payorId,
        payorFhirId,
      } satisfies BillingCoverageOption);
      render(
        <MemoryRouter>
          <QueryClientProvider client={queryClient}>
            <InsuranceSection
              coverageType={coverageType}
              getCoverageIdFromClaim={() => 'coverage-1'}
              claim={makeClaim(AR_STAGE.insurancePayer)}
              updateResource={vi.fn()}
              showAddButton={false}
              onAdd={vi.fn()}
            />
          </QueryClientProvider>
        </MemoryRouter>
      );

      expect(await screen.findByText('Selected Payer')).toBeInTheDocument();
      const link = screen.queryByRole('link', { name: 'Selected Payer' });
      if (href) expect(link).toHaveAttribute('href', href);
      else expect(link).not.toBeInTheDocument();
    }
  );
});

describe('ClaimDetail — remits', () => {
  beforeEach(() => {
    getBillingClaimDetailMock.mockReset();
  });

  it('renders remit rows with payment details and adjustment codes', async () => {
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.insurancePayer),
      remits: [
        makeRemit({
          adjustments: [
            {
              groupCode: 'PR',
              reasonCode: '1',
              amount: 15,
            },
            {
              groupCode: 'CO',
              reasonCode: '45',
              amount: 20,
            },
          ],
          paymentReconciliationId: 'payment-reconciliation-1',
          checkNumber: 'CHK-1',
          checkDate: '2026-07-10',
        }),
      ],
    });
    renderDetail();

    fireEvent.click(await screen.findByRole('tab', { name: 'Dx, Service Lines & Remits' }));

    const remits = await screen.findByRole('table', { name: 'Remits' });
    expect(cellTexts(within(remits).getByText('Test Payer').closest('tr'))).toEqual([
      '07/08/2026',
      '07/10/2026',
      'Test PayerPrimary',
      'CHK-1',
      'PR-1 $15.00CO-45 $20.00',
      '$80.00',
      '$60.00',
      '$20.00',
    ]);
  });

  it('renders each amount by state: missing as a dash, zero as $0.00, positive as currency', async () => {
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.insurancePayer),
      remits: [
        makeRemit({
          claimResponseId: 'cr-2',
          date: '2026-07-09T10:00:00.000Z',
          payerName: 'Aetna',
          eraStatusCode: '',
          allowed: null,
          paid: 0,
          patientResp: 20,
        }),
      ],
    });
    renderDetail();

    fireEvent.click(await screen.findByRole('tab', { name: 'Dx, Service Lines & Remits' }));

    expect(cellTexts((await screen.findByText('Aetna')).closest('tr'))).toEqual([
      '07/09/2026',
      '-',
      'Aetna',
      '-',
      '-',
      '-',
      '$0.00',
      '$20.00',
    ]);
  });

  it('opens the ERA behind a remit in a new tab, and leaves a remit with no known ERA inert', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.insurancePayer),
      remits: [
        makeRemit({
          claimResponseId: 'cr-linked',
          payerName: 'Linked Payer',
          paymentReconciliationId: 'payment-reconciliation-1',
        }),
        makeRemit({ claimResponseId: 'cr-unlinked', payerName: 'Unlinked Payer' }),
      ],
    });
    renderDetail();

    fireEvent.click(await screen.findByRole('tab', { name: 'Dx, Service Lines & Remits' }));

    fireEvent.click((await screen.findByText('Unlinked Payer')).closest('tr') as HTMLElement);
    expect(openSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Linked Payer').closest('tr') as HTMLElement);
    expect(openSpy).toHaveBeenCalledWith('/eras/payment-reconciliation-1', '_blank', 'noopener');
    openSpy.mockRestore();
  });

  it('opens the ERA behind a focused remit row from Enter or Space', async () => {
    const user = userEvent.setup();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.insurancePayer),
      remits: [
        makeRemit({
          claimResponseId: 'cr-linked',
          payerName: 'Linked Payer',
          paymentReconciliationId: 'payment-reconciliation-1',
          checkNumber: 'CHK1',
        }),
        makeRemit({ claimResponseId: 'cr-unlinked', payerName: 'Unlinked Payer' }),
      ],
    });
    renderDetail();

    fireEvent.click(await screen.findByRole('tab', { name: 'Dx, Service Lines & Remits' }));

    expect((await screen.findByText('Unlinked Payer')).closest('tr')).not.toHaveAttribute('tabindex');
    const row = screen.getByText('Linked Payer').closest('tr') as HTMLElement;
    expect(row).toHaveAttribute('tabindex', '0');

    act(() => row.focus());
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(openSpy).toHaveBeenCalledTimes(2);
    expect(openSpy).toHaveBeenLastCalledWith('/eras/payment-reconciliation-1', '_blank', 'noopener');

    // the check link opens the ERA itself; its keys do not reach the row
    fireEvent.keyDown(within(row).getByRole('link', { name: 'CHK1' }), { key: 'Enter' });
    expect(openSpy).toHaveBeenCalledTimes(2);
    openSpy.mockRestore();
  });

  it('shows the empty state when the claim has no remits', async () => {
    getBillingClaimDetailMock.mockResolvedValue(makeClaim(AR_STAGE.insurancePayer));
    renderDetail();

    fireEvent.click(await screen.findByRole('tab', { name: 'Dx, Service Lines & Remits' }));

    expect(await screen.findByText('No remits yet')).toBeInTheDocument();
  });
});

describe('ClaimDetail — insurance payments', () => {
  beforeEach(() => {
    getBillingClaimDetailMock.mockReset();
  });

  it('lists insurance payments and opens the ERA in a new tab on row click or Enter', async () => {
    const user = userEvent.setup();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.insurancePayer),
      insurancePayments: [makePayment({ payerClaimControlNumber: 'ICN0012345' })],
    });
    renderDetail();

    const remitsTab = await screen.findByRole('tab', { name: 'Dx, Service Lines & Remits' });
    fireEvent.click(remitsTab);

    const checkLink = await screen.findByRole('link', { name: 'ERA0000000001' });
    expect(checkLink).toHaveAttribute('href', '/eras/payment-reconciliation-1');
    expect(checkLink).toHaveAttribute('target', '_blank');

    const row = checkLink.closest('tr');
    expect(cellTexts(row)).toEqual(['07/07/2026', '07/08/2026', 'CIGNA', 'ERA0000000001', 'ICN0012345', '$350.00']);

    fireEvent.click(row as HTMLElement);
    expect(openSpy).toHaveBeenCalledWith('/eras/payment-reconciliation-1', '_blank', 'noopener');
    expect(screen.queryByText('ERA page')).not.toBeInTheDocument();

    act(() => row?.focus());
    await user.keyboard('{Enter}');
    expect(openSpy).toHaveBeenCalledTimes(2);
    expect(openSpy).toHaveBeenLastCalledWith('/eras/payment-reconciliation-1', '_blank', 'noopener');
    openSpy.mockRestore();
  });
});

describe('ClaimDetail — service line remit details', () => {
  const serviceLines: ClaimDetailResponse['serviceLines'] = [
    {
      sequence: 1,
      cptCode: 'A7020',
      description: '',
      modifiers: [],
      units: 1,
      charges: 201.04,
      serviceDate: '2026-08-14',
      placeOfService: '',
      diagnosisPointers: [],
      revenueCode: '',
    },
    {
      sequence: 2,
      cptCode: '99203',
      description: '',
      modifiers: [],
      units: 1,
      charges: 20,
      serviceDate: '2026-08-14',
      placeOfService: '',
      diagnosisPointers: [],
      revenueCode: '',
    },
  ];

  const remit = makeRemit({
    claimResponseId: 'cr-1',
    date: '2026-08-18T10:00:00Z',
    payerName: 'Employers Mutual',
    eraStatusCode: '1',
    allowed: 176.83,
    paid: 136.83,
    patientResp: 40,
    adjustments: [
      { groupCode: 'CO', reasonCode: '45', amount: 40.21 },
      { groupCode: 'PR', reasonCode: '3', amount: 25 },
      { groupCode: 'CO', reasonCode: '45', amount: 4 },
      { groupCode: 'PR', reasonCode: '1', amount: 15 },
    ],
    paymentReconciliationId: 'payment-reconciliation-1',
    checkNumber: 'CHK00012347',
    checkDate: '2026-08-22',
    serviceLines: [
      makeRemitLine({
        claimItemSequence: 1,
        cptCode: 'A7020',
        billed: 201.04,
        allowed: 160.83,
        paid: 135.83,
        copay: 25,
        adjustments: [
          { groupCode: 'CO', reasonCode: '45', amount: 40.21 },
          { groupCode: 'PR', reasonCode: '3', amount: 25 },
        ],
      }),
      makeRemitLine({
        itemSequence: 2,
        claimItemSequence: 2,
        cptCode: '99203',
        billed: 20,
        allowed: 16,
        paid: 1,
        deductible: 15,
        adjustments: [
          { groupCode: 'CO', reasonCode: '45', amount: 4 },
          { groupCode: 'PR', reasonCode: '1', amount: 15 },
        ],
      }),
    ],
  });

  const claimWithRemits = (overrides: Partial<ClaimDetailResponse> = {}): ClaimDetailResponse => ({
    ...makeClaim(AR_STAGE.patient),
    created: '2026-08-14',
    firstSubmittedDate: '2026-08-15T12:00:00Z',
    serviceLines,
    billed: 221.04,
    allowed: 176.83,
    insurancePaid: 136.83,
    patientResp: 40,
    patientPaid: 60,
    balance: -20,
    adjudicated: true,
    remits: [remit],
    insurancePayments: [
      makePayment({
        paymentReconciliationId: 'payment-reconciliation-1',
        checkNumber: 'CHK00012347',
        remitDate: '2026-08-18T09:00:00Z',
        checkDate: '2026-08-22',
        paymentAmount: 500,
        payerName: 'Employers Mutual',
      }),
      makePayment({
        paymentReconciliationId: 'payment-reconciliation-2',
        checkNumber: 'CHK00012345',
        payerName: 'Employers Mutual',
      }),
    ],
    ...overrides,
  });

  const openRemitsTab = async (): Promise<void> => {
    fireEvent.click(await screen.findByRole('tab', { name: 'Dx, Service Lines & Remits' }));
  };

  beforeEach(() => {
    getBillingClaimDetailMock.mockReset();
  });

  it("lists each line's charge, then the payer's response and its adjustments in their columns", async () => {
    getBillingClaimDetailMock.mockResolvedValue(claimWithRemits());
    renderDetail();
    await openRemitsTab();

    const line1 = await screen.findByRole('table', { name: 'Remit details for line 1' });
    expect(
      within(line1)
        .getAllByRole('columnheader')
        .map((header) => header.textContent)
    ).toEqual([
      '',
      'Date',
      'Type',
      'Billed',
      'Allowed',
      'Ins adj',
      'Ins paid',
      'Deductible',
      'Co-ins',
      'Copay',
      'Patient',
    ]);
    expect(cellTexts(within(line1).getByText('Charge').closest('tr'))).toEqual([
      '',
      '08/15/2026',
      'Charge',
      '$201.04',
      '',
    ]);
    // Patient is the line's patient responsibility: here all of it is the copay
    const payerRow = within(line1).getByText('Employers Mutual').closest('tr') as HTMLElement;
    expect(cellTexts(payerRow)).toEqual([
      '',
      '08/18/2026',
      'Employers Mutual',
      '$201.04',
      '$160.83',
      '$40.21',
      '$135.83',
      '$0.00',
      '$0.00',
      '$25.00',
      '$25.00',
    ]);
    // what the patient owes is boxed in orange like the allowed and paid amounts; nothing owed stays plain
    expect(Array.from(payerRow.querySelectorAll('.MuiChip-colorWarning'), (chip) => chip.textContent)).toEqual([
      '$25.00',
      '$25.00',
    ]);
    // the default CARCs (CO-45, PR-1/2/3) live in the columns; they get no rows of their own
    expect(within(line1).queryByText('CO-45')).not.toBeInTheDocument();
    expect(within(line1).queryByText('PR-3')).not.toBeInTheDocument();

    const line2 = screen.getByRole('table', { name: 'Remit details for line 2' });
    expect(within(line2).queryByText('PR-1')).not.toBeInTheDocument();
    expect(cellTexts(within(line2).getByText('Employers Mutual').closest('tr')).slice(7)).toEqual([
      '$15.00',
      '$0.00',
      '$0.00',
      '$15.00',
    ]);
  });

  it("shows the line's whole patient responsibility under Patient, including patient-responsibility adjustments with no column of their own (PR-96)", async () => {
    getBillingClaimDetailMock.mockResolvedValue(
      claimWithRemits({
        remits: [
          {
            ...remit,
            serviceLines: [
              makeRemitLine({
                claimItemSequence: 1,
                cptCode: 'A7020',
                billed: 201.04,
                allowed: 100,
                paid: 83,
                deductible: 10,
                adjustments: [
                  { groupCode: 'CO', reasonCode: '45', amount: 5 },
                  { groupCode: 'PR', reasonCode: '1', amount: 10 },
                  { groupCode: 'PR', reasonCode: '96', amount: 7 },
                ],
              }),
            ],
          },
        ],
      })
    );
    renderDetail();
    await openRemitsTab();

    const line1 = await screen.findByRole('table', { name: 'Remit details for line 1' });
    const cells = cellTexts(within(line1).getByText('Employers Mutual').closest('tr'));
    expect(cells.slice(7)).toEqual(['$10.00', '$0.00', '$0.00', '$17.00']);
    // PR-1 is a column, so no row; PR-96 has no column of its own and keeps one
    expect(within(line1).queryByText('PR-1')).not.toBeInTheDocument();
    expect(cellTexts(within(line1).getByText('PR-96').closest('tr')).slice(7)).toEqual(['', '', '', '$7.00']);
  });

  it('dates the charge by when the claim was created when it was never submitted', async () => {
    getBillingClaimDetailMock.mockResolvedValue(claimWithRemits({ firstSubmittedDate: '' }));
    renderDetail();
    await openRemitsTab();

    const line1 = await screen.findByRole('table', { name: 'Remit details for line 1' });
    expect(cellTexts(within(line1).getByText('Charge').closest('tr'))[1]).toBe('08/14/2026');
  });

  it("sizes every line's ledger columns alike, to fit the claim's longest amount", async () => {
    const columnWidths = (table: HTMLElement): string[] =>
      Array.from(table.querySelectorAll('col'), (col) => col.style.width);
    const amountColumnCh = (widths: string[]): number => Number(/calc\(([\d.]+)ch/.exec(widths[3])?.[1]);

    getBillingClaimDetailMock.mockResolvedValue(claimWithRemits());
    renderDetail();
    await openRemitsTab();
    const line1 = columnWidths(await screen.findByRole('table', { name: 'Remit details for line 1' }));
    expect(columnWidths(screen.getByRole('table', { name: 'Remit details for line 2' }))).toEqual(line1);
    // the type column takes whatever the others leave
    expect(line1[2]).toBe('');
    expect(new Set(line1.slice(3)).size).toBe(1);
    cleanup();

    getBillingClaimDetailMock.mockResolvedValue(
      claimWithRemits({
        serviceLines: serviceLines.map((line, index) => (index ? line : { ...line, charges: 12345.67 })),
      })
    );
    renderDetail();
    await openRemitsTab();
    const wider = columnWidths(await screen.findByRole('table', { name: 'Remit details for line 2' }));
    expect(amountColumnCh(wider)).toBeGreaterThan(amountColumnCh(line1));
  });

  it("opens each line's details by default and collapses them from the toggle", async () => {
    getBillingClaimDetailMock.mockResolvedValue(claimWithRemits());
    renderDetail();
    await openRemitsTab();

    const toggle = await screen.findByRole('button', { name: 'Toggle remit details for line 1' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('table', { name: 'Remit details for line 1' })).toBeInTheDocument();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() =>
      expect(screen.queryByRole('table', { name: 'Remit details for line 1' })).not.toBeInTheDocument()
    );
    expect(screen.getByRole('table', { name: 'Remit details for line 2' })).toBeInTheDocument();
  });

  it('shows remit lines that are not on the claim as service lines built from the ERA', async () => {
    getBillingClaimDetailMock.mockResolvedValue(
      claimWithRemits({
        remits: [
          {
            ...remit,
            serviceLines: [
              ...remit.serviceLines,
              makeRemitLine({
                itemSequence: null,
                claimItemSequence: null,
                isClaimLevel: true,
                serviceDate: '',
                units: null,
                adjustments: [{ groupCode: 'OA', reasonCode: '23', amount: 2 }],
              }),
              // the payer adjudicated a code we didn't bill
              makeRemitLine({
                itemSequence: 3,
                claimItemSequence: null,
                cptCode: '99214',
                billed: 150,
                allowed: 90,
                paid: 90,
                adjustments: [{ groupCode: 'CO', reasonCode: '45', amount: 60 }],
              }),
            ],
          },
        ],
      })
    );
    renderDetail();
    await openRemitsTab();

    // each unmatched group is labeled by a chip, not a prose header
    expect(await screen.findByText('Remit Lines Not On Claim')).toBeInTheDocument();
    expect(screen.getByText('Claim Level Remit Lines')).toBeInTheDocument();
    expect(screen.queryByText('Claim-level & unmatched remit lines')).not.toBeInTheDocument();

    const codedRow = screen
      .getByRole('button', { name: 'Toggle remit details for 99214 (not on claim)' })
      .closest('tr');
    expect(cellTexts(codedRow)).toEqual(['', '', 'ERA', '2026-08-14', '99214', '-', '-', '-', '1 UN', '$150.00']);
    const codedLedger = screen.getByRole('table', { name: 'Remit details for 99214 (not on claim)' });
    expect(within(codedLedger).queryByText('Charge')).not.toBeInTheDocument();
    // its CO-45 shows under Ins adj on the remit's row rather than a row of its own
    expect(within(codedLedger).queryByText('CO-45')).not.toBeInTheDocument();
    expect(cellTexts(within(codedLedger).getByText('Employers Mutual').closest('tr'))[5]).toBe('$60.00');

    const claimLevelRow = screen
      .getByRole('button', { name: 'Toggle remit details for claim-level adjustments' })
      .closest('tr') as HTMLElement;
    expect(cellTexts(claimLevelRow)).toEqual(['', '', 'ERA', '-', 'Claim-level', '-', '-', '-', '-', '-']);
    const claimLevelLedger = screen.getByRole('table', { name: 'Remit details for claim-level adjustments' });
    expect(cellTexts(within(claimLevelLedger).getByText('OA-23').closest('tr'))[5]).toBe('$2.00');

    // the claim-level adjustments come after the lines the payer adjudicated
    expect(codedRow?.compareDocumentPosition(claimLevelRow) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('highlights a remit line with its remit and check on hover, and opens its card from the info icon', async () => {
    const user = userEvent.setup();
    getBillingClaimDetailMock.mockResolvedValue(claimWithRemits());
    renderDetail();
    await openRemitsTab();

    const line1 = await screen.findByRole('table', { name: 'Remit details for line 1' });
    const remitRow = within(screen.getByRole('table', { name: 'Remits' }))
      .getByRole('link', { name: 'CHK00012347' })
      .closest('tr');
    const payments = screen.getByRole('table', { name: 'Insurance payments' });
    const checkRow = within(payments).getByRole('link', { name: 'CHK00012347' }).closest('tr');
    const otherCheckRow = within(payments).getByRole('link', { name: 'CHK00012345' }).closest('tr');

    // hovering lights up its remit and check, but opens no card
    await user.hover(within(line1).getByText('$40.21'));
    expect(remitRow).toHaveClass('Mui-selected');
    expect(checkRow).toHaveClass('Mui-selected');
    expect(otherCheckRow).not.toHaveClass('Mui-selected');
    expect(screen.queryByRole('dialog', { name: 'Remit line details' })).not.toBeInTheDocument();

    // the card spells out every adjustment, the columned defaults included
    await user.click(within(line1).getByRole('button', { name: 'Show remit details' }));
    const card = await screen.findByRole('dialog', { name: 'Remit line details' });
    expect(within(card).getByText('Employers Mutual')).toBeInTheDocument();
    expect(within(card).getByText('Primary')).toBeInTheDocument();
    expect(within(card).getByText("Paid less: billed amount is above the payer's allowed rate")).toBeInTheDocument();
    expect(within(card).getByText("Patient's copay for the visit")).toBeInTheDocument();
    expect(within(card).getByText('$40.21')).toBeInTheDocument();
    expect(within(card).getByText('CHK00012347')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Copy check number' })).toBeInTheDocument();
    expect(within(card).getByText('08/22/2026')).toBeInTheDocument();
    expect(within(card).getByText('Adjudicated as A7020')).toBeInTheDocument();

    // it stays open after the mouse leaves, and clicks inside it keep it open
    await user.unhover(within(line1).getByText('$40.21'));
    await user.click(within(card).getByText('Adjudicated as A7020'));
    expect(screen.getByRole('dialog', { name: 'Remit line details' })).toBeInTheDocument();
    expect(remitRow).toHaveClass('Mui-selected');

    // opening another line's card replaces it
    const line2 = screen.getByRole('table', { name: 'Remit details for line 2' });
    await user.click(within(line2).getByRole('button', { name: 'Show remit details' }));
    await waitFor(() => expect(screen.getAllByRole('dialog', { name: 'Remit line details' })).toHaveLength(1));
    expect(
      within(screen.getByRole('dialog', { name: 'Remit line details' })).getByText(
        "Counted toward the patient's deductible"
      )
    ).toBeInTheDocument();

    // the close button closes it
    await user.click(screen.getByRole('button', { name: 'Close remit details' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Remit line details' })).not.toBeInTheDocument());

    // so does a click outside it, which also clears the highlight
    await user.click(within(line1).getByRole('button', { name: 'Show remit details' }));
    await screen.findByRole('dialog', { name: 'Remit line details' });
    await user.click(document.body);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Remit line details' })).not.toBeInTheDocument());
    expect(remitRow).not.toHaveClass('Mui-selected');
    expect(checkRow).not.toHaveClass('Mui-selected');
  });

  it('opens a remit card from the keyboard, focuses into it, and returns focus on Escape', async () => {
    const user = userEvent.setup();
    getBillingClaimDetailMock.mockResolvedValue(claimWithRemits());
    renderDetail();
    await openRemitsTab();

    const line1 = await screen.findByRole('table', { name: 'Remit details for line 1' });
    const trigger = within(line1).getByRole('button', { name: 'Show remit details' });
    act(() => trigger.focus());
    await user.keyboard('{Enter}');

    const card = await screen.findByRole('dialog', { name: 'Remit line details' });
    await waitFor(() => expect(within(card).getByRole('button', { name: 'Close remit details' })).toHaveFocus());
    await user.tab();
    expect(within(card).getByRole('button', { name: 'Copy check number' })).toHaveFocus();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Remit line details' })).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it('highlights a remit line with its remit and check while it has focus', async () => {
    getBillingClaimDetailMock.mockResolvedValue(claimWithRemits());
    renderDetail();
    await openRemitsTab();

    const line1 = await screen.findByRole('table', { name: 'Remit details for line 1' });
    const remitRow = within(screen.getByRole('table', { name: 'Remits' }))
      .getByRole('link', { name: 'CHK00012347' })
      .closest('tr');
    const label = within(line1).getByText('Employers Mutual').closest('[tabindex="0"]') as HTMLElement;

    act(() => label.focus());
    expect(remitRow).toHaveClass('Mui-selected');

    act(() => label.blur());
    expect(remitRow).not.toHaveClass('Mui-selected');
  });

  it('totals the allowed amount, insurance paid by payer rank, and what the patient owes', async () => {
    getBillingClaimDetailMock.mockResolvedValue(
      claimWithRemits({
        remits: [
          makeRemit({
            claimResponseId: 'cr-secondary',
            eraStatusCode: '2',
            paid: 10,
            paymentReconciliationId: 'payment-reconciliation-2',
          }),
          remit,
        ],
      })
    );
    renderDetail();
    await openRemitsTab();

    const totals = await screen.findByRole('group', { name: 'Remit totals' });
    expect(within(totals).getByText('$176.83')).toBeInTheDocument();
    expect(within(totals).getByText('Primary')).toBeInTheDocument();
    expect(within(totals).getByText('$136.83')).toBeInTheDocument();
    expect(within(totals).getByText('Secondary')).toBeInTheDocument();
    expect(within(totals).getByText('$10.00')).toBeInTheDocument();
    expect(within(totals).getByText('$40.00')).toBeInTheDocument();
    expect(within(totals).getByText('$60.00')).toBeInTheDocument();
    expect(within(totals).getByText('-$20.00')).toBeInTheDocument();
  });

  it('shows patient responsibility as unknown while no remit has reported it', async () => {
    getBillingClaimDetailMock.mockResolvedValue(claimWithRemits({ patientResp: null }));
    renderDetail();
    await openRemitsTab();

    const totals = await screen.findByRole('group', { name: 'Remit totals' });
    expect(within(totals).getByText('Unknown')).toBeInTheDocument();
  });

  it('shows the service lines as before when no ERA is matched', async () => {
    getBillingClaimDetailMock.mockResolvedValue(claimWithRemits({ remits: [], insurancePayments: [] }));
    renderDetail();
    await openRemitsTab();

    const cptCell = await screen.findByText('A7020');
    const table = cptCell.closest('table') as HTMLElement;
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent)
    ).toEqual(['', '#', 'Date of Service', 'CPT Code', 'Modifiers', 'Dx', 'POS', 'Qty', 'Billed']);
    expect(screen.queryByRole('button', { name: /Toggle remit details/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Charge')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Remit totals' })).not.toBeInTheDocument();
  });
});

describe('ClaimDetail — run rules engine button', () => {
  beforeEach(() => {
    getBillingClaimDetailMock.mockReset();
    runBillingRulesEngineMock.mockReset();
    enqueueSnackbarMock.mockReset();
  });

  it('shows Submit claim for a claim in Insurance Payer AR', async () => {
    getBillingClaimDetailMock.mockResolvedValue(makeClaim(AR_STAGE.insurancePayer));
    renderDetail();

    expect(await screen.findByRole('button', { name: 'Submit Claim' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Prepare for Invoice' })).not.toBeInTheDocument();
  });

  it('shows Prepare for invoice for a claim in Non-insurance Payer AR', async () => {
    getBillingClaimDetailMock.mockResolvedValue(makeClaim(AR_STAGE.nonInsurancePayer));
    renderDetail();

    expect(await screen.findByRole('button', { name: 'Prepare for Invoice' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Submit Claim' })).not.toBeInTheDocument();
  });

  it('shows Prepare for invoice for a self-pay claim in Patient AR', async () => {
    getBillingClaimDetailMock.mockResolvedValue(makeClaim(AR_STAGE.patient)); // coverageFhirId '' -> self-pay
    renderDetail();

    expect(await screen.findByRole('button', { name: 'Prepare for Invoice' })).toBeEnabled();
  });

  it('shows Prepare for invoice for a Patient AR claim with insurance coverage', async () => {
    getBillingClaimDetailMock.mockResolvedValue({ ...makeClaim(AR_STAGE.patient), coverageFhirId: 'coverage-1' });
    renderDetail();

    const prepareButton = await screen.findByRole('button', { name: 'Prepare for Invoice' });
    expect(prepareButton).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Submit Claim' })).not.toBeInTheDocument();
  });

  it('hides the run button when the claim has no AR stage', async () => {
    getBillingClaimDetailMock.mockResolvedValue(makeClaim(''));
    renderDetail();
    await screen.findByText('No AR Stage');
    expect(screen.queryByRole('button', { name: 'Prepare for Invoice' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit Claim' })).not.toBeInTheDocument();
  });

  it('runs the claim submission rules through the confirm dialog', async () => {
    getBillingClaimDetailMock.mockResolvedValue(makeClaim(AR_STAGE.insurancePayer));
    runBillingRulesEngineMock.mockResolvedValue({
      results: [{ claimId: 'claim-1', taskId: 'task-1', engine: 'claim-submission' }],
    });
    renderDetail();

    const submitButton = await screen.findByRole('button', { name: 'Submit Claim' });
    fireEvent.click(submitButton);

    const confirmButton = await screen.findByRole('button', { name: 'Run rules' });
    fireEvent.click(confirmButton);

    await waitFor(() =>
      expect(runBillingRulesEngineMock).toHaveBeenCalledWith(
        {},
        { claimIds: ['claim-1'], submissionType: 'new', submissionInsurance: 'primary', skipRules: false }
      )
    );
    expect(enqueueSnackbarMock).toHaveBeenCalledWith(
      'Claim Submission Rules started — when every rule passes, the claim is submitted to the payer; a Hold keeps the claim for review. Refresh to see the result.',
      { variant: 'info' }
    );
  });

  describe('correction and void submissions without a stored PCCN', () => {
    const openSubmitDialog = async (): Promise<HTMLElement> => {
      getBillingClaimDetailMock.mockResolvedValue(makeClaim(AR_STAGE.insurancePayer));
      runBillingRulesEngineMock.mockResolvedValue({
        results: [{ claimId: 'claim-1', taskId: 'task-1', engine: 'claim-submission' }],
      });
      renderDetail();
      fireEvent.click(await screen.findByRole('button', { name: 'Submit Claim' }));
      return screen.findByRole('dialog');
    };
    const pccnField = (dialog: HTMLElement): HTMLElement =>
      within(dialog).getByRole('textbox', { name: /Payer Claim Control Number/ });

    it.each(['Correction', 'Void Claim'] as const)('allows %s and blocks submitting without a PCCN', async (label) => {
      const dialog = await openSubmitDialog();

      const radio = within(dialog).getByRole('radio', { name: label });
      expect(radio).toBeEnabled();
      fireEvent.click(radio);

      expect(pccnField(dialog)).toHaveValue('');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Run rules' }));

      expect(await within(dialog).findByText('Payer Claim Control Number is required')).toBeInTheDocument();
      expect(runBillingRulesEngineMock).not.toHaveBeenCalled();
    });

    it('blocks a whitespace-only PCCN', async () => {
      const dialog = await openSubmitDialog();
      fireEvent.click(within(dialog).getByRole('radio', { name: 'Correction' }));
      fireEvent.change(pccnField(dialog), { target: { value: '   ' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Run rules' }));

      expect(await within(dialog).findByText('Payer Claim Control Number is required')).toBeInTheDocument();
      expect(runBillingRulesEngineMock).not.toHaveBeenCalled();
    });

    it('submits the PCCN without surrounding whitespace', async () => {
      const dialog = await openSubmitDialog();
      fireEvent.click(within(dialog).getByRole('radio', { name: 'Correction' }));
      fireEvent.change(pccnField(dialog), { target: { value: '  PCCN-123  ' } });
      expect(pccnField(dialog)).toHaveValue('PCCN-123');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Run rules' }));

      await waitFor(() =>
        expect(runBillingRulesEngineMock).toHaveBeenCalledWith(
          {},
          {
            claimIds: ['claim-1'],
            skipRules: false,
            submissionType: 'correction',
            submissionInsurance: 'primary',
            payerClaimControlNumber: 'PCCN-123',
          }
        )
      );
    });

    it.each([
      ['Correction', 'correction'],
      ['Void Claim', 'void'],
    ] as const)('submits %s with the entered PCCN once valid', async (label, submissionType) => {
      const dialog = await openSubmitDialog();
      fireEvent.click(within(dialog).getByRole('radio', { name: label }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Run rules' }));
      expect(await within(dialog).findByText('Payer Claim Control Number is required')).toBeInTheDocument();

      fireEvent.change(pccnField(dialog), { target: { value: 'PCCN-123' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Run rules' }));

      await waitFor(() =>
        expect(runBillingRulesEngineMock).toHaveBeenCalledWith(
          {},
          {
            claimIds: ['claim-1'],
            skipRules: false,
            submissionType,
            submissionInsurance: 'primary',
            payerClaimControlNumber: 'PCCN-123',
          }
        )
      );
      expect(runBillingRulesEngineMock).toHaveBeenCalledTimes(1);
    });

    it('drops the PCCN requirement when switching back to New Submission', async () => {
      const dialog = await openSubmitDialog();
      fireEvent.click(within(dialog).getByRole('radio', { name: 'Correction' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Run rules' }));
      expect(await within(dialog).findByText('Payer Claim Control Number is required')).toBeInTheDocument();

      fireEvent.click(within(dialog).getByRole('radio', { name: 'New Submission' }));
      expect(within(dialog).queryByRole('textbox', { name: /Payer Claim Control Number/ })).not.toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Run rules' }));

      await waitFor(() =>
        expect(runBillingRulesEngineMock).toHaveBeenCalledWith(
          {},
          {
            claimIds: ['claim-1'],
            skipRules: false,
            submissionType: 'new',
            submissionInsurance: 'primary',
            payerClaimControlNumber: undefined,
          }
        )
      );
    });
  });

  it('runs the pre-invoice rules through the Prepare for invoice dialog', async () => {
    getBillingClaimDetailMock.mockResolvedValue(makeClaim(AR_STAGE.nonInsurancePayer));
    runBillingRulesEngineMock.mockResolvedValue({
      results: [{ claimId: 'claim-1', taskId: 'task-1', engine: 'non-insurance-payer-pre-invoice' }],
    });
    renderDetail();

    fireEvent.click(await screen.findByRole('button', { name: 'Prepare for Invoice' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Run rules' }));

    await waitFor(() =>
      expect(runBillingRulesEngineMock).toHaveBeenCalledWith(
        {},
        { claimIds: ['claim-1'], skipRules: false, submissionType: 'new', submissionInsurance: 'primary' }
      )
    );
    expect(enqueueSnackbarMock).toHaveBeenCalledWith(
      'Non-Insurance Payer Pre-Invoice Rules started — when every rule passes, the Non-insurance AR Status moves to Ready to invoice; a Hold keeps the claim for review. Refresh to see the result.',
      { variant: 'info' }
    );
  });
});

describe('ClaimDetail — patient payments', () => {
  beforeEach(() => {
    getBillingClaimDetailMock.mockReset();
  });

  it('lists patient payments, including a negative refund', async () => {
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.patient),
      patientPayments: [
        {
          paymentNoticeId: 'pn-1',
          paymentDate: '2026-07-10',
          amount: 60,
          method: 'check',
          description: 'check collected at front desk',
          checkNumber: '1234',
          status: 'active',
        },
        {
          paymentNoticeId: 'pn-2',
          paymentDate: '2026-07-11',
          amount: -20,
          method: 'card',
          description: 'partial refund',
          status: 'active',
          outcome: 'complete',
        },
        {
          paymentNoticeId: 'pn-3',
          paymentDate: '2026-07-12',
          amount: -5,
          method: 'card',
          description: 'refund awaiting stripe',
          status: 'active',
          outcome: 'queued',
        },
      ],
    });
    renderDetail();

    const paymentsTab = await screen.findByRole('tab', { name: 'Payments & Write-offs' });
    fireEvent.click(paymentsTab);

    const paymentRow = (await screen.findByText('check collected at front desk')).closest('tr');
    expect(paymentRow).not.toBeNull();
    const paymentCells = within(paymentRow as HTMLElement)
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
    expect(paymentCells).toEqual(['07/10/2026', 'check', 'check collected at front desk', '1234', 'Paid', '$60.00']);

    const refundRow = (await screen.findByText('partial refund')).closest('tr');
    const refundCells = within(refundRow as HTMLElement)
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
    expect(refundCells).toEqual(['07/11/2026', 'card', 'partial refund', '-', 'Refunded', '-$20.00']);

    const pendingRefundRow = screen.getByText('refund awaiting stripe').closest('tr');
    const pendingRefundCells = within(pendingRefundRow as HTMLElement)
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
    expect(pendingRefundCells).toEqual([
      '07/12/2026',
      'card',
      'refund awaiting stripe',
      '-',
      'Refund pending',
      '-$5.00',
    ]);
  });

  it('shows the empty state when the claim has no patient payments', async () => {
    getBillingClaimDetailMock.mockResolvedValue(makeClaim(AR_STAGE.patient));
    renderDetail();

    const paymentsTab = await screen.findByRole('tab', { name: 'Payments & Write-offs' });
    fireEvent.click(paymentsTab);

    expect(await screen.findByText('No patient payments yet')).toBeInTheDocument();
    expect(screen.queryByText('NIO Payments')).not.toBeInTheDocument();
  });

  it("lists the claim's share of NIO invoice payments apart from patient payments", async () => {
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.nonInsurancePayer),
      nonInsurancePayerFhirId: 'nio-1',
      nioPayments: [
        {
          paymentNoticeId: 'pn-nio',
          invoiceId: 'invoice-1',
          paymentDate: '2026-07-20',
          amount: 150,
          method: 'wire',
          reference: 'WIRE-88',
          status: 'active',
        },
      ],
    });
    renderDetail();

    const paymentsTab = await screen.findByRole('tab', { name: 'Payments & Write-offs' });
    fireEvent.click(paymentsTab);

    const invoiceLink = await screen.findByRole('link', { name: 'View invoice' });
    expect(invoiceLink).toHaveAttribute('href', '/invoices/invoice-1');
    const nioCells = within(invoiceLink.closest('tr') as HTMLElement)
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
    expect(nioCells).toEqual(['07/20/2026', 'Wire', 'WIRE-88', 'View invoice', 'Paid', '$150.00']);
    expect(screen.getByText('No patient payments yet')).toBeInTheDocument();
  });

  it('shows what the NIO paid beside the balance it settled', async () => {
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.nonInsurancePayer),
      billed: 150,
      nioPaid: 150,
      balance: 0,
    });
    renderDetail();

    const nioPaidLabel = await screen.findByText('NIO Paid');
    expect(nioPaidLabel.parentElement?.parentElement).toHaveTextContent('NIO Paid$150.00');
  });
});

describe('ClaimDetail — provisional balance indicator', () => {
  beforeEach(() => {
    getBillingClaimDetailMock.mockReset();
  });

  it('flags the balance as provisional when the claim is not adjudicated', async () => {
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.patient),
      adjudicated: false,
    });
    renderDetail();

    expect(await screen.findByRole('img', { name: PROVISIONAL_BALANCE_HINT })).toBeInTheDocument();
  });

  it('flags the balance as provisional when remits came back but none reported patient responsibility', async () => {
    // e.g. a CO-B16 denial: the open balance may still be the payer's
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.patient),
      adjudicated: true,
      patientResp: null,
    });
    renderDetail();

    expect(await screen.findByRole('img', { name: UNDETERMINED_PATIENT_RESP_HINT })).toBeInTheDocument();
  });

  it('does not flag the balance once a remit reports patient responsibility', async () => {
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.patient),
      adjudicated: true,
      patientResp: 0,
    });
    renderDetail();

    await screen.findAllByText('Jane Doe');
    expect(screen.queryByRole('img', { name: PROVISIONAL_BALANCE_HINT })).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: UNDETERMINED_PATIENT_RESP_HINT })).not.toBeInTheDocument();
  });
});

describe('ClaimDetail — header copy buttons', () => {
  beforeEach(() => {
    getBillingClaimDetailMock.mockReset();
  });

  it('copies the claim id and the pcn from the header', async () => {
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.patient),
      pcn: 'claim1',
    });
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText,
      },
      writable: true,
      configurable: true,
    });
    renderDetail();

    const copyClaimId = await screen.findByRole('button', { name: 'Copy Claim ID' });
    await user.click(copyClaimId);
    expect(writeText).toHaveBeenCalledWith('claim-1');

    const copyPcn = screen.getByRole('button', { name: 'Copy PCN' });
    await user.click(copyPcn);
    expect(writeText).toHaveBeenCalledWith('CLAIM1');
  });

  it('offers no copy button for an empty pcn', async () => {
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.patient),
      pcn: '',
    });
    renderDetail();

    expect(await screen.findByRole('button', { name: 'Copy Claim ID' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy PCN' })).not.toBeInTheDocument();
  });
});

describe('ClaimDetail: notes drawer', () => {
  const noteMessage = 'Called payer, on hold pending medical records';
  const noteEntry = {
    id: 'prov-note',
    recorded: '2026-06-01T12:00:00Z',
    activity: 'Note',
    actor: {
      display: 'Jane Doe',
      type: 'user' as const,
    },
    changes: [],
    message: noteMessage,
  };

  beforeEach(() => {
    getBillingClaimDetailMock.mockReset();
    getBillingClaimDetailMock.mockResolvedValue(makeClaim(AR_STAGE.patient));
    getBillingClaimHistoryMock.mockReset();
    getBillingClaimHistoryMock.mockResolvedValue({ entries: [] });
    addBillingClaimNoteMock.mockReset();
    addBillingClaimNoteMock.mockResolvedValue({ ok: true });
  });

  it('opens the notes drawer from the header button', async () => {
    const user = userEvent.setup();
    renderDetail();

    const notesButton = await screen.findByRole('button', { name: 'Notes' });
    await user.click(notesButton);

    expect(await screen.findByLabelText('Add a note')).toBeInTheDocument();
  });

  it('drops an unsent draft when the user moves to another claim', async () => {
    const otherClaim = {
      id: 'claim-2',
      status: '',
      arStage: AR_STAGE.patient,
      serviceDate: '2026-01-02',
      payerName: 'Acme Health',
      billed: 100,
      cptCodes: ['99213'],
    };
    getBillingClaimDetailMock.mockImplementation((_client: unknown, { claimId }: { claimId: string }) =>
      Promise.resolve({
        ...makeClaim(AR_STAGE.patient),
        id: claimId,
        otherClaims: claimId === 'claim-1' ? [otherClaim] : [],
      })
    );
    const user = userEvent.setup();
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Notes' }));
    const draft = await screen.findByLabelText('Add a note');
    fireEvent.change(draft, { target: { value: 'draft for the first claim' } });
    await user.click(screen.getByRole('button', { name: 'Close' }));

    // the page behind the drawer stays hidden from the accessibility tree until the drawer has slid out
    await user.click(await screen.findByRole('tab', { name: 'Other Claims' }));
    await user.click(await screen.findByText('claim-2'));

    await user.click(await screen.findByRole('button', { name: 'Notes' }));
    expect(await screen.findByLabelText('Add a note')).toHaveValue('');
  });

  it('shows a note posted from the drawer on the already-open History tab', async () => {
    const user = userEvent.setup();
    renderDetail();

    const historyTab = await screen.findByRole('tab', { name: 'History' });
    await user.click(historyTab);
    await waitFor(() => expect(getBillingClaimHistoryMock).toHaveBeenCalled());
    expect(screen.getByText('No history recorded for this claim yet.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Notes' }));
    const input = await screen.findByLabelText('Add a note');
    fireEvent.change(input, { target: { value: noteMessage } });

    getBillingClaimHistoryMock.mockResolvedValue({ entries: [noteEntry] });
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(addBillingClaimNoteMock).toHaveBeenCalled());

    await user.click(screen.getByRole('button', { name: 'Close' }));

    const historyTable = await screen.findByRole('table');
    expect(within(historyTable).getByText(noteMessage)).toBeInTheDocument();
    expect(within(historyTable).getByText('Note')).toBeInTheDocument();
  });
});

describe('ClaimDetail: timely filing report', () => {
  const fileName = 'Timely_Filing_Report_Q78291-A_20260806_1023.pdf';
  const pdfBase64 = 'JVBERi0xLjc=';

  beforeEach(() => {
    getBillingClaimDetailMock.mockReset();
    getBillingClaimDetailMock.mockResolvedValue(makeClaim(AR_STAGE.insurancePayer));
    createTimelyFilingReportMock.mockReset();
    createTimelyFilingReportMock.mockResolvedValue({
      fileName,
      pdfBase64,
    });
    downloadBase64FileMock.mockReset();
    enqueueSnackbarMock.mockReset();
  });

  it('downloads the generated report without filing it against the claim', async () => {
    const user = userEvent.setup();
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Downloads' }));
    await user.click(screen.getByRole('menuitem', { name: /proof of timely filing/i }));

    await waitFor(() =>
      expect(createTimelyFilingReportMock).toHaveBeenCalledWith(oystehrZambdaStub, {
        claimId: 'claim-1',
      })
    );
    expect(downloadBase64FileMock).toHaveBeenCalledWith(fileName, pdfBase64, 'application/pdf');
    // The report changes nothing on the claim, so there is nothing to refetch.
    expect(getBillingClaimDetailMock).toHaveBeenCalledTimes(1);
    expect(enqueueSnackbarMock).not.toHaveBeenCalled();
  });

  it('reports a failure instead of downloading', async () => {
    const user = userEvent.setup();
    createTimelyFilingReportMock.mockRejectedValue(new Error('Claim has no acknowledgments'));
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Downloads' }));
    await user.click(screen.getByRole('menuitem', { name: /proof of timely filing/i }));

    await waitFor(() => expect(enqueueSnackbarMock).toHaveBeenCalled());
    expect(downloadBase64FileMock).not.toHaveBeenCalled();
    // The biller can try again.
    await user.click(screen.getByRole('button', { name: 'Downloads' }));
    expect(await screen.findByRole('menuitem', { name: /proof of timely filing/i })).not.toHaveAttribute(
      'aria-disabled',
      'true'
    );
  });
});

describe('ClaimDetail — other provider section', () => {
  const otherProviderOption = {
    id: 'prov-9',
    kind: 'individual' as const,
    name: 'Refer, Jane',
    firstName: 'Jane',
    lastName: 'Refer',
    npi: '1234567893',
    taxonomyCode: '207Q00000X',
    address: '',
    renders: true,
    bills: false,
    status: 'active' as const,
    workingCopyReferenceResourceId: 'src-prov-1',
  };

  beforeEach(() => {
    getBillingClaimDetailMock.mockReset();
    getBillingProviderMock.mockReset();
    updateBillingProviderMock.mockReset();
    updateBillingResourceMock.mockReset();
  });

  it('shows the other provider with its role and a source link', async () => {
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.insurancePayer),
      otherProviderId: 'prov-9',
      otherProviderType: 'Practitioner',
      otherProviderRole: 'referring',
      otherProviderName: 'Refer, Jane',
      otherProviderNpi: '1234567893',
    });
    getBillingProviderMock.mockResolvedValue(otherProviderOption);
    renderDetail();

    const section = (await screen.findByText('Other Provider')).closest('.MuiCard-root') as HTMLElement;
    expect(await within(section).findByText('Refer, Jane')).toBeInTheDocument();
    expect(within(section).getByText(/NPI 1234567893/)).toBeInTheDocument();
    expect(within(section).getByText('Referring', { selector: 'span' })).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: 'Go to source' })).toHaveAttribute(
      'href',
      '/rendering-providers/src-prov-1'
    );
  });

  it('saves a role-only change re-attaching the current provider', async () => {
    const user = userEvent.setup();
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.insurancePayer),
      otherProviderId: 'prov-9',
      otherProviderType: 'Practitioner',
      otherProviderRole: 'referring',
      otherProviderName: 'Refer, Jane',
      otherProviderNpi: '1234567893',
    });
    getBillingProviderMock.mockResolvedValue(otherProviderOption);
    updateBillingProviderMock.mockResolvedValue({});
    updateBillingResourceMock.mockResolvedValue({ id: 'claim-1' });
    renderDetail();

    const section = (await screen.findByText('Other Provider')).closest('.MuiCard-root') as HTMLElement;
    await within(section).findByText('Refer, Jane');
    await user.click(within(section).getByRole('button', { name: 'Edit' }));
    await user.click(within(section).getByLabelText('Type'));
    await user.click(await screen.findByRole('option', { name: 'Supervising' }));
    await user.click(within(section).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(updateBillingResourceMock).toHaveBeenCalledWith(oystehrZambdaStub, {
        resourceType: 'Claim',
        resourceId: 'claim-1',
        claimId: 'claim-1',
        fields: { otherProvider: { id: 'prov-9', type: 'Practitioner', role: 'supervising' } },
      })
    );
    await waitFor(() => expect(updateBillingProviderMock).toHaveBeenCalled());
  });

  it('removes the provider through the confirm flow', async () => {
    const user = userEvent.setup();
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.insurancePayer),
      otherProviderId: 'prov-9',
      otherProviderType: 'Practitioner',
      otherProviderRole: 'ordering',
      otherProviderName: 'Refer, Jane',
    });
    getBillingProviderMock.mockResolvedValue(otherProviderOption);
    updateBillingResourceMock.mockResolvedValue({ id: 'claim-1' });
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Remove provider' }));
    await user.click(await screen.findByRole('button', { name: 'Confirm' }));

    await waitFor(() =>
      expect(updateBillingResourceMock).toHaveBeenCalledWith(oystehrZambdaStub, {
        resourceType: 'Claim',
        resourceId: 'claim-1',
        claimId: 'claim-1',
        fields: { otherProvider: null },
      })
    );
  });
});

describe('ClaimDetail — non-insurance payer section', () => {
  beforeEach(() => {
    getBillingClaimDetailMock.mockReset();
    searchBillingNonInsuranceOrgsMock.mockReset();
    updateBillingResourceMock.mockReset();
  });

  it('links the stamped payer to its non-insurance organization page', async () => {
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.nonInsurancePayer),
      nonInsurancePayerFhirId: 'nio-1',
      nonInsurancePayerName: 'FedEx',
    });
    renderDetail();

    expect(await screen.findByText('Non-Insurance Coverage')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'FedEx' });
    expect(link).toHaveAttribute('href', '/non-insurance-organizations/nio-1');
  });

  it('shows the Employer chip and coverage types from the organization', async () => {
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.nonInsurancePayer),
      nonInsurancePayerFhirId: 'nio-1',
      nonInsurancePayerName: 'FedEx',
    });
    searchBillingNonInsuranceOrgsMock.mockResolvedValue({
      organizations: [
        {
          id: 'nio-1',
          name: 'FedEx',
          employer: true,
          active: true,
          contacts: [],
          covers: [{ category: 'workers-comp', billingMode: 'direct' }, { category: 'occupational-medicine' }],
        },
      ],
      total: 1,
      offset: 0,
      pageSize: 100,
    });
    renderDetail();

    expect(await screen.findByText('Employer')).toBeInTheDocument();
    expect(screen.getByText('Workers Comp · Occupational Medicine')).toBeInTheDocument();
  });

  it('shows the empty state for a non-insurance AR claim whose visit had no employer', async () => {
    getBillingClaimDetailMock.mockResolvedValue(makeClaim(AR_STAGE.nonInsurancePayer));
    renderDetail();

    expect(await screen.findByText('Non-Insurance Coverage')).toBeInTheDocument();
    expect(screen.getByText('No non-insurance coverage specified')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove payer' })).not.toBeInTheDocument();
  });

  it('is rendered with the empty state even for insurance claims', async () => {
    getBillingClaimDetailMock.mockResolvedValue(makeClaim(AR_STAGE.insurancePayer));
    renderDetail();

    expect(await screen.findByText('Non-Insurance Coverage')).toBeInTheDocument();
    expect(screen.getByText('No non-insurance coverage specified')).toBeInTheDocument();
  });

  it('sets a payer through the edit form', async () => {
    const user = userEvent.setup();
    getBillingClaimDetailMock.mockResolvedValue(makeClaim(AR_STAGE.nonInsurancePayer));
    searchBillingNonInsuranceOrgsMock.mockResolvedValue({
      organizations: [
        { id: 'nio-1', name: 'FedEx', employer: true, active: true, contacts: [], covers: [] },
        { id: 'nio-2', name: 'Inactive Org', employer: true, active: false, contacts: [], covers: [] },
      ],
      total: 2,
      offset: 0,
      pageSize: 100,
    });
    updateBillingResourceMock.mockResolvedValue({ id: 'claim-1' });
    renderDetail();

    const section = (await screen.findByText('Non-Insurance Coverage')).closest('.MuiCard-root') as HTMLElement;
    await user.click(within(section).getByRole('button', { name: 'Edit' }));
    await user.click(within(section).getByLabelText('Choose payer'));

    // Generous timeout: the options wait on a 300ms-debounced fetch, slow enough to flake at 1s.
    const fedEx = await screen.findByRole('option', { name: 'FedEx' }, { timeout: 5000 });
    // Inactive organizations can't be chosen as the payer.
    expect(screen.queryByRole('option', { name: 'Inactive Org' })).not.toBeInTheDocument();

    await user.click(fedEx);
    await user.click(within(section).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(updateBillingResourceMock).toHaveBeenCalledWith(oystehrZambdaStub, {
        resourceType: 'Claim',
        resourceId: 'claim-1',
        claimId: 'claim-1',
        fields: { nonInsurancePayer: { id: 'nio-1' } },
      })
    );
  });

  it('opens edit mode with the current payer prefilled and saves a replacement', async () => {
    const user = userEvent.setup();
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.nonInsurancePayer),
      nonInsurancePayerFhirId: 'nio-1',
      nonInsurancePayerName: 'FedEx',
    });
    searchBillingNonInsuranceOrgsMock.mockResolvedValue({
      organizations: [
        { id: 'nio-1', name: 'FedEx', employer: true, active: true, contacts: [], covers: [] },
        { id: 'nio-3', name: 'UPS', employer: true, active: true, contacts: [], covers: [] },
      ],
      total: 2,
      offset: 0,
      pageSize: 100,
    });
    updateBillingResourceMock.mockResolvedValue({ id: 'claim-1' });
    renderDetail();

    const section = (await screen.findByText('Non-Insurance Coverage')).closest('.MuiCard-root') as HTMLElement;
    await user.click(within(section).getByRole('button', { name: 'Edit' }));

    const input = within(section).getByLabelText('Payer');
    expect(input).toHaveValue('FedEx');

    await user.click(input);
    // Wait out the debounced fetch, then check the current payer appears once, merged with the
    // loaded options.
    await screen.findByRole('option', { name: 'UPS' }, { timeout: 5000 });
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['FedEx', 'UPS']);

    await user.click(screen.getByRole('option', { name: 'UPS' }));
    await user.click(within(section).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(updateBillingResourceMock).toHaveBeenCalledWith(oystehrZambdaStub, {
        resourceType: 'Claim',
        resourceId: 'claim-1',
        claimId: 'claim-1',
        fields: { nonInsurancePayer: { id: 'nio-3' } },
      })
    );
  });

  it('removes the payer through the confirm flow', async () => {
    const user = userEvent.setup();
    getBillingClaimDetailMock.mockResolvedValue({
      ...makeClaim(AR_STAGE.nonInsurancePayer),
      nonInsurancePayerFhirId: 'nio-1',
      nonInsurancePayerName: 'FedEx',
    });
    updateBillingResourceMock.mockResolvedValue({ id: 'claim-1' });
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Remove payer' }));
    await user.click(await screen.findByRole('button', { name: 'Confirm' }));

    await waitFor(() =>
      expect(updateBillingResourceMock).toHaveBeenCalledWith(oystehrZambdaStub, {
        resourceType: 'Claim',
        resourceId: 'claim-1',
        claimId: 'claim-1',
        fields: { nonInsurancePayer: null },
      })
    );
  });
});
