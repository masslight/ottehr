// vi.mock calls must come before any component imports (Vitest hoists them).

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => vi.fn(),
    useParams: () => ({ id: 'appt-1' }),
  };
});

vi.mock('notistack', () => ({
  enqueueSnackbar: vi.fn(),
}));

vi.mock('../../src/hooks/useAppClients', () => ({
  useApiClients: () => ({ oystehrZambda: {} }),
}));

vi.mock('../../src/hooks/useEvolveUser', () => ({
  default: () => ({ hasRole: () => false }),
}));

vi.mock('../../src/hooks/useCommandPaletteSource', () => ({
  useCommandPaletteSource: vi.fn(),
}));

vi.mock('../../src/hooks/usePendingQuickPick', () => ({
  usePendingQuickPick: vi.fn(),
}));

const TEST_QUICK_PICK = {
  id: 'qp-1',
  name: 'Test Quick Pick',
  procedureType: 'laceration-repair',
  procedureDetails: 'Quick pick procedure details',
  cptCodes: [{ code: '12042', display: 'Intermediate repair' }],
  lengthCm: 3.2,
  repairDepth: 'subcutaneous-layered',
};

vi.mock('../../src/hooks/useMergedQuickPicks', () => ({
  sortQuickPicks: vi.fn(),
  useMergedProcedureQuickPicks: () => ({ quickPicks: [TEST_QUICK_PICK], loading: false, refetch: vi.fn() }),
}));

vi.mock('../../src/shared/hooks/useDebounce', () => ({
  useDebounce: () => ({ debounce: (cb: () => void) => cb(), clear: vi.fn() }),
}));

const { visitAccess } = vi.hoisted(() => ({ visitAccess: { readOnly: false } }));
vi.mock('../../src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => ({ isAppointmentReadOnly: visitAccess.readOnly }),
}));

const { mockSaveChartData, mockDeleteChartData, mockSetPartialChartData } = vi.hoisted(() => ({
  mockSetPartialChartData: vi.fn(),
  mockSaveChartData: vi.fn().mockResolvedValue({ chartData: { procedures: [{ resourceId: 'saved-proc-1' }] } }),
  mockDeleteChartData: vi.fn().mockResolvedValue({}),
}));

vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({ encounter: { id: 'enc-procedure-test' } }),
  useSaveChartData: () => ({ mutateAsync: mockSaveChartData }),
  useDeleteChartData: () => ({ mutateAsync: mockDeleteChartData }),
}));

const { mockChartData, mockSearchCodes } = vi.hoisted(() => ({
  mockSearchCodes: { codes: [] as { code: string; display: string }[] },
  mockChartData: { patientId: 'patient-1' } as Pick<AllChartValues, 'diagnosis' | 'procedures'> & { patientId: string },
}));

vi.mock('../../src/features/visits/shared/hooks/useChartData', () => ({
  useChartData: () => ({
    chartData: mockChartData,
    setPartialChartData: (data: Parameters<UseChartDataResult['setPartialChartData']>[0]) => {
      mockSetPartialChartData(data);
      Object.assign(mockChartData, data);
    },
    chartDataSetState: (updater: Parameters<UseChartDataResult['chartDataSetState']>[0]) => {
      const next =
        typeof updater === 'function' ? updater({ chartData: mockChartData, isChartDataLoading: false }) : updater;
      if (next.chartData) Object.assign(mockChartData, next.chartData);
    },
  }),
}));

vi.mock('../../src/features/visits/shared/stores/appointment/appointment.queries', () => ({
  useGetCPTHCPCSSearch: () => ({ isFetching: false, data: { codes: [] } }),
  useICD10SearchNew: ({ search }: { search: string }) => ({
    isFetching: false,
    data: { codes: search ? mockSearchCodes.codes : [] },
  }),
}));

vi.mock('../../src/components/AccordionCard', () => ({
  AccordionCard: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('../../src/components/ActionsList', () => ({
  ActionsList: () => <div />,
}));

vi.mock('../../src/components/DeleteIconButton', () => ({
  DeleteIconButton: () => <div />,
}));

vi.mock('../../src/components/RoundedButton', () => ({
  RoundedButton: ({ children, onClick, disabled, 'data-testid': dataTestId }: any) => (
    <button onClick={onClick} disabled={disabled} data-testid={dataTestId}>
      {children}
    </button>
  ),
}));

vi.mock('../../src/features/visits/in-person/components/procedures/useProcedureSelectOptions', () => ({
  useProcedureSelectOptions: () => ({
    data: {
      procedureTypes: [{ code: 'test', name: 'Test procedure' }],
      medicationsUsed: [],
      bodySites: ['Other'],
      bodySides: [],
      techniques: [],
      supplies: ['Other'],
      complications: ['Other'],
      patientResponses: [],
      postProcedureInstructions: ['Other'],
      timeSpent: [],
    },
    isLoading: false,
  }),
}));

vi.mock('../../src/components/WithTooltip', () => ({
  TooltipWrapper: ({ children }: any) => <div>{children}</div>,
  CPT_TOOLTIP_PROPS: {},
}));

vi.mock('../../src/features/visits/shared/components/PageTitle', () => ({
  PageTitle: () => <div />,
}));

vi.mock('../../src/features/visits/shared/components/QuickPicksButton', () => ({
  QuickPicksButton: ({ quickPicks, onSelect }: any) => (
    <button onClick={() => onSelect(quickPicks[0])}>Select Quick Pick</button>
  ),
}));

vi.mock('../../src/api/api', () => ({
  createProcedureQuickPick: vi.fn(),
  getProcedureQuickPicks: vi.fn().mockResolvedValue({ quickPicks: [] }),
  updateProcedureQuickPick: vi.fn(),
}));

// Component and store imports come after all vi.mock calls.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactNode } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { AllChartValues } from 'utils/lib/types/api/chart-data/chart-data.types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataTestIds } from '../../src/constants/data-test-ids';
import { OTHER } from '../../src/features/visits/in-person/pages/procedureOtherFields';
import ProceduresNew from '../../src/features/visits/in-person/pages/ProceduresNew';
import type { UseChartDataResult } from '../../src/features/visits/shared/hooks/useChartData';
import { useProcedureStore } from '../../src/state/draft-data.store';

const ENCOUNTER_ID = 'enc-procedure-test';

const createWrapper = (): ((props: { children: ReactNode }) => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>{children}</BrowserRouter>
    </QueryClientProvider>
  );
};

const renderComponent = (): ReturnType<typeof render> => render(<ProceduresNew />, { wrapper: createWrapper() });

beforeEach(() => {
  vi.clearAllMocks();
  visitAccess.readOnly = false;
  mockSearchCodes.codes = [];
  delete mockChartData.diagnosis;
  delete mockChartData.procedures;
  useProcedureStore.getState().clearDraft(ENCOUNTER_ID);
  // Stub the consent-PDF request; all API hooks are mocked above.
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, headers: { get: () => '' } }));
});

afterEach(() => vi.unstubAllGlobals());

describe('ProceduresNew — draft store', () => {
  // --- Banner (UnsavedDraftWarning) tests ---

  it('shows the draft banner when a draft exists for the encounter', async () => {
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, { procedureDetails: 'Detailed description here' });
    renderComponent();
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
  });

  it('does not show the draft banner when no draft exists', async () => {
    renderComponent();
    // Give effects time to settle before asserting absence.
    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  it('banner shows the "in progress" message when a draft exists', async () => {
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, { procedureDetails: 'Detailed description here' });
    renderComponent();
    await waitFor(() => {
      expect(screen.getByText(/you have a procedure in progress/i)).toBeInTheDocument();
    });
  });

  // --- Clear Form button tests ---

  it('renders the Clear Form button when there is no procedureId', () => {
    renderComponent();
    expect(screen.getByRole('button', { name: /clear form/i })).toBeInTheDocument();
  });

  it('Clear Form button displays the text "Clear Form"', () => {
    renderComponent();
    const btn = screen.getByRole('button', { name: /clear form/i });
    expect(btn).toHaveTextContent('Clear Form');
  });

  // --- Form population from draft ---

  it('populates the Procedure details field with the value from the draft', async () => {
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, { procedureDetails: 'Detailed description here' });
    renderComponent();
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: /procedure details/i })).toHaveValue('Detailed description here');
    });
  });

  it('hides Site and the standard fields EKG omits but keeps consent, instructions and procedure details', async () => {
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, { procedureType: 'EKG' });
    renderComponent();
    await waitFor(() => {
      expect(screen.getByTestId(dataTestIds.documentProcedurePage.postProcedureInstructions)).toBeInTheDocument();
    });
    for (const testId of [
      dataTestIds.documentProcedurePage.site,
      dataTestIds.documentProcedurePage.sideOfBody,
      dataTestIds.documentProcedurePage.anaesthesia,
      dataTestIds.documentProcedurePage.technique,
      dataTestIds.documentProcedurePage.instruments,
      dataTestIds.documentProcedurePage.specimenSent,
      dataTestIds.documentProcedurePage.complications,
      dataTestIds.documentProcedurePage.patientResponse,
      dataTestIds.documentProcedurePage.timeSpent,
    ])
      expect(screen.queryByTestId(testId)).not.toBeInTheDocument();
    expect(screen.queryByText('Site')).not.toBeInTheDocument();
    expect(screen.queryByText('Technique')).not.toBeInTheDocument();
    expect(screen.getByTestId(dataTestIds.documentProcedurePage.consentForProcedure)).toBeInTheDocument();
    expect(screen.getByTestId(dataTestIds.documentProcedurePage.procedureDetails)).toBeInTheDocument();
  });

  it('still shows an omitted EKG field, Site included, that already has a value', async () => {
    useProcedureStore
      .getState()
      .setDraft(ENCOUNTER_ID, { procedureType: 'EKG', timeSpent: '< 5 min', bodySite: 'Chest', bodySide: 'Left' });
    renderComponent();
    await waitFor(() => {
      expect(screen.getByTestId(dataTestIds.documentProcedurePage.timeSpent)).toBeInTheDocument();
    });
    expect(screen.getByTestId(dataTestIds.documentProcedurePage.site)).toHaveTextContent(/chest/i);
    expect(screen.getByTestId(dataTestIds.documentProcedurePage.sideOfBody)).toBeInTheDocument();
    expect(screen.queryByTestId(dataTestIds.documentProcedurePage.complications)).not.toBeInTheDocument();
  });

  // --- Clear Form clears the draft store ---

  it('clicking Clear Form removes the draft from the store', async () => {
    const user = userEvent.setup();
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, { procedureDetails: 'Detailed description here' });
    renderComponent();
    await user.click(screen.getByRole('button', { name: /clear form/i }));
    expect(useProcedureStore.getState().hasDraft(ENCOUNTER_ID)).toBe(false);
  });

  // --- Clear Form resets the procedureDetails field ---

  it('clicking Clear Form resets the Procedure details field to empty', async () => {
    const user = userEvent.setup();
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, { procedureDetails: 'Detailed description here' });
    renderComponent();
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: /procedure details/i })).toHaveValue('Detailed description here');
    });
    await user.click(screen.getByRole('button', { name: /clear form/i }));
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: /procedure details/i })).toHaveValue('');
    });
  });

  // --- Quick Picks persist to the draft ---

  it('selecting a quick pick persists its procedureType to the draft', async () => {
    const user = userEvent.setup();
    renderComponent();
    await user.click(screen.getByRole('button', { name: /select quick pick/i }));
    await waitFor(() => {
      expect(useProcedureStore.getState().getDraft(ENCOUNTER_ID).procedureType).toBe(TEST_QUICK_PICK.procedureType);
    });
  });

  it('selecting a quick pick persists its other fields to the draft', async () => {
    const user = userEvent.setup();
    renderComponent();
    await user.click(screen.getByRole('button', { name: /select quick pick/i }));
    await waitFor(() => {
      expect(useProcedureStore.getState().getDraft(ENCOUNTER_ID).procedureDetails).toBe(
        TEST_QUICK_PICK.procedureDetails
      );
      expect(useProcedureStore.getState().getDraft(ENCOUNTER_ID).lengthCm).toBe(TEST_QUICK_PICK.lengthCm);
      expect(useProcedureStore.getState().getDraft(ENCOUNTER_ID).repairDepth).toBe(TEST_QUICK_PICK.repairDepth);
    });
  });
});

describe('ProceduresNew — Other field fallback on save', () => {
  it.each([
    { testId: dataTestIds.documentProcedurePage.site, field: 'bodySite', textField: 'otherBodySite' },
    {
      testId: dataTestIds.documentProcedurePage.complications,
      field: 'complications',
      textField: 'otherComplications',
    },
  ])('preserves custom $field text when Other is selected again', async ({ testId, field, textField }) => {
    const user = userEvent.setup();
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, {
      procedureType: 'Test procedure',
      [field]: OTHER,
      [textField]: 'Custom answer',
    });
    renderComponent();
    await user.click(screen.getByTestId(testId));
    await user.click(screen.getByRole('option', { name: OTHER }));
    await user.keyboard('{Escape}');
    expect(screen.getByTestId(testId)).toHaveTextContent('Custom answer');
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    await waitFor(() => expect(mockSaveChartData).toHaveBeenCalledTimes(2));
    expect(mockSaveChartData.mock.calls[1][0].procedures[0][field]).toBe('Custom answer');
  });

  const saveDraftAndSubmit = async (draft: Record<string, unknown>): Promise<void> => {
    const user = userEvent.setup();
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, { procedureType: 'Test procedure', ...draft });
    renderComponent();
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    await waitFor(() => {
      expect(mockSaveChartData).toHaveBeenCalledTimes(2);
    });
  };

  it('falls back to "Other" for bodySite when otherBodySite is blank, instead of sending an empty string', async () => {
    await saveDraftAndSubmit({ bodySite: OTHER, otherBodySite: undefined });
    const procedurePayload = mockSaveChartData.mock.calls[1][0].procedures[0];
    expect(procedurePayload.bodySite).toBe(OTHER);
  });

  it('falls back to "Other" for bodySite when otherBodySite is only whitespace', async () => {
    await saveDraftAndSubmit({ bodySite: OTHER, otherBodySite: '   ' });
    const procedurePayload = mockSaveChartData.mock.calls[1][0].procedures[0];
    expect(procedurePayload.bodySite).toBe(OTHER);
  });

  it('uses the trimmed otherBodySite text when it is non-blank', async () => {
    await saveDraftAndSubmit({ bodySite: OTHER, otherBodySite: '  Left elbow  ' });
    const procedurePayload = mockSaveChartData.mock.calls[1][0].procedures[0];
    expect(procedurePayload.bodySite).toBe('Left elbow');
  });

  it('falls back to "Other" for complications when otherComplications is blank, instead of sending an empty string', async () => {
    await saveDraftAndSubmit({ complications: OTHER, otherComplications: undefined });
    const procedurePayload = mockSaveChartData.mock.calls[1][0].procedures[0];
    expect(procedurePayload.complications).toBe(OTHER);
  });

  it('uses the trimmed otherComplications text when it is non-blank', async () => {
    await saveDraftAndSubmit({ complications: OTHER, otherComplications: '  Minor bleeding  ' });
    const procedurePayload = mockSaveChartData.mock.calls[1][0].procedures[0];
    expect(procedurePayload.complications).toBe('Minor bleeding');
  });
});

describe('ProceduresNew — sentence layout', () => {
  it('offers the visit diagnoses as one-click picks and links the charted Condition on save', async () => {
    const user = userEvent.setup();
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, { procedureType: 'Test procedure' });
    mockChartData.diagnosis = [
      { code: 'S61.411A', display: 'Laceration of right hand', isPrimary: true, resourceId: 'cond-1' },
      { code: 'J06.9', display: 'Acute URI', isPrimary: false, resourceId: 'cond-2' },
      // The same code charted twice (e.g. by an earlier procedure) is offered once.
      { code: 'J06.9', display: 'Acute URI', isPrimary: false, resourceId: 'cond-3' },
    ];
    renderComponent();

    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.addDiagnosis));
    // The charted diagnoses are listed as soon as the popover opens, before anything is typed.
    expect(screen.getAllByRole('option', { name: 'J06.9 Acute URI' })).toHaveLength(1);
    await user.click(screen.getByRole('option', { name: 'S61.411A Laceration of right hand' }));
    expect(screen.getByTestId(dataTestIds.documentProcedurePage.diagnosis)).toHaveTextContent(
      'Laceration of right hand S61.411A'
    );

    // A diagnosis already on the procedure is not offered again.
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.addDiagnosis));
    expect(screen.getByRole('option', { name: 'J06.9 Acute URI' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'S61.411A Laceration of right hand' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');

    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    await waitFor(() => {
      expect(mockSaveChartData).toHaveBeenCalledTimes(2);
    });
    // Nothing new to create: the charted Condition is linked by its resourceId.
    expect(mockSaveChartData.mock.calls[0][0].diagnosis).toEqual([]);
    expect(mockSaveChartData.mock.calls[1][0].procedures[0].diagnoses).toEqual([
      expect.objectContaining({ code: 'S61.411A', resourceId: 'cond-1' }),
    ]);
  });

  it('starts optional blanks empty and saves picks as their stored values', async () => {
    const user = userEvent.setup();
    renderComponent();
    expect(screen.queryByText(/Please include body part/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Checks current as of/)).not.toBeInTheDocument();
    const consent = screen.getByTestId(dataTestIds.documentProcedurePage.consentForProcedure);
    expect(consent).toHaveTextContent('consent');
    expect(screen.getByTestId(dataTestIds.documentProcedurePage.specimenSent)).toHaveTextContent('specimen');
    expect(screen.getByTestId(dataTestIds.documentProcedurePage.performedBy)).toHaveTextContent('performed by');

    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.procedureType));
    await user.click(screen.getByRole('option', { name: 'Test procedure' }));
    await user.click(consent);
    await user.click(screen.getByRole('option', { name: 'obtained' }));
    expect(consent).toHaveTextContent('obtained');
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.specimenSent));
    await user.click(screen.getByRole('option', { name: 'not sent' }));
    // "Both" is stored as-is but reads as its display wording in the sentence.
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.performedBy));
    await user.click(screen.getByRole('option', { name: 'provider and healthcare staff' }));
    expect(screen.getByTestId(dataTestIds.documentProcedurePage.performedBy)).toHaveTextContent(
      'provider and healthcare staff'
    );

    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    await waitFor(() => {
      expect(mockSaveChartData).toHaveBeenCalledTimes(2);
    });
    const procedurePayload = mockSaveChartData.mock.calls[1][0].procedures[0];
    expect(procedurePayload).toMatchObject({ consentObtained: true, specimenSent: false, performerType: 'Both' });
  });

  it('writes the site sentence with the side in brackets', () => {
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, { procedureType: 'Test procedure' });
    renderComponent();
    const side = screen.getByTestId(dataTestIds.documentProcedurePage.sideOfBody);
    expect(side.closest('.MuiTypography-root')?.textContent?.replace(/⁠/g, '')).toBe('Site: site/location (side).');
  });

  it('asks the IV Therapy Or IV Catheter site and side in its own sections, in order', () => {
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, { procedureType: 'IV Therapy Or IV Catheter' });
    renderComponent();
    expect(screen.queryByTestId(dataTestIds.documentProcedurePage.sideOfBody)).not.toBeInTheDocument();
    const headings = screen.getAllByRole('heading').map((heading) => heading.textContent);
    expect(headings.filter((text) => text?.startsWith('Catheter') || text === 'Injection/infusion')).toEqual([
      'Catheter insertion',
      'Injection/infusion',
      'Catheter removal',
    ]);
  });
});

describe('ProceduresNew — save validation and shared diagnoses', () => {
  it('rejects a missing type without opening its blank', async () => {
    const user = userEvent.setup();
    renderComponent();
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    expect(await screen.findByText('This field is required')).toBeInTheDocument();
    expect(mockSaveChartData).not.toHaveBeenCalled();
  });

  it('rejects an invalid type restored from a draft without opening its blank', async () => {
    const user = userEvent.setup();
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, { procedureType: 'Invalid  type' });
    renderComponent();
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    expect(await screen.findByText('No leading, trailing, or consecutive spaces allowed')).toBeInTheDocument();
    expect(mockSaveChartData).not.toHaveBeenCalled();
  });

  it('rejects typed invalid text when the outside click also presses Save', async () => {
    const user = userEvent.setup();
    renderComponent();
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.procedureType));
    await user.type(screen.getByRole('combobox', { name: 'Procedure type' }), 'Invalid  type');
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    expect(screen.queryByRole('dialog', { name: 'Procedure type' })).not.toBeInTheDocument();
    expect(await screen.findByText('No leading, trailing, or consecutive spaces allowed')).toBeInTheDocument();
    expect(mockSaveChartData).not.toHaveBeenCalled();
  });

  it('unlinks a shared diagnosis on edit without deleting it from the visit', async () => {
    const user = userEvent.setup();
    const diagnosis = { code: 'J06.9', display: 'Acute URI', isPrimary: false, resourceId: 'shared-condition' };
    mockChartData.diagnosis = [diagnosis];
    mockChartData.procedures = [
      { resourceId: 'existing-procedure', procedureType: 'Test procedure', diagnoses: [diagnosis] },
    ];
    render(<ProceduresNew procedureId="existing-procedure" />, { wrapper: createWrapper() });
    await user.click(await screen.findByRole('button', { name: 'Remove J06.9' }));
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    await waitFor(() => expect(mockSaveChartData).toHaveBeenCalledTimes(2));
    expect(mockSaveChartData.mock.calls[1][0]).toMatchObject({
      cleanupProcedureDiagnoses: true,
      procedures: [{ resourceId: 'existing-procedure', diagnoses: [] }],
    });
    expect(mockDeleteChartData).not.toHaveBeenCalled();
    expect(mockChartData.diagnosis).toEqual([diagnosis]);
  });

  it('renders custom answers in their blanks, edits Other inside the popover, and saves the same values', async () => {
    const user = userEvent.setup();
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, {
      procedureType: 'Test procedure',
      bodySite: OTHER,
      otherBodySite: 'Left elbow',
      suppliesUsed: [OTHER],
      otherSuppliesUsed: 'Custom dressing',
      complications: OTHER,
      otherComplications: 'Minor bleeding',
      postInstructions: [OTHER],
      otherPostInstructions: 'Return tomorrow',
    });
    renderComponent();
    expect(screen.getByTestId(dataTestIds.documentProcedurePage.site)).toHaveTextContent('Left elbow');
    expect(screen.getByTestId(dataTestIds.documentProcedurePage.instruments)).toHaveTextContent('Custom dressing');
    expect(screen.getByTestId(dataTestIds.documentProcedurePage.complications)).toHaveTextContent('Minor bleeding');
    expect(screen.getByTestId(dataTestIds.documentProcedurePage.postProcedureInstructions)).toHaveTextContent(
      'Return tomorrow'
    );
    expect(screen.queryByRole('textbox', { name: 'Other site/location' })).not.toBeInTheDocument();
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.site));
    const other = screen.getByRole('textbox', { name: 'Other site/location' });
    await user.clear(other);
    await user.type(other, 'Right elbow');
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    await waitFor(() => expect(mockSaveChartData).toHaveBeenCalledTimes(2));
    expect(mockSaveChartData.mock.calls[1][0].procedures[0]).toMatchObject({
      bodySite: 'Right elbow',
      suppliesUsed: 'Other: Custom dressing',
      complications: 'Minor bleeding',
      postInstructions: 'Other: Return tomorrow',
    });
  });
});

describe('procedure diagnosis search and cleanup', () => {
  it.each([true, false])('removes only the clicked duplicate-code diagnosis (has IDs: %s)', async (hasIds) => {
    const user = userEvent.setup();
    const first = { code: 'J06.9', display: 'First URI', isPrimary: false, resourceId: hasIds ? 'first' : undefined };
    const second = {
      code: 'J06.9',
      display: 'Second URI',
      isPrimary: false,
      resourceId: hasIds ? 'second' : undefined,
    };
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, {
      procedureType: 'Test procedure',
      diagnoses: [first, second],
    });
    renderComponent();
    await user.click(screen.getAllByRole('button', { name: 'Remove J06.9' })[1]);
    expect(screen.getByTestId(dataTestIds.documentProcedurePage.diagnosis)).toHaveTextContent('First URI');
    expect(screen.queryByText('Second URI J06.9')).not.toBeInTheDocument();
    expect(useProcedureStore.getState().getDraft(ENCOUNTER_ID).diagnoses).toEqual([first]);
  });

  it.each([false, true])('merges reused Conditions into the latest chart by ID (cleanup: %s)', async (cleanup) => {
    const user = userEvent.setup();
    const previous = { code: 'OLD', display: 'Previous', isPrimary: false, resourceId: 'previous' };
    const existing = { code: 'NEW', display: 'Old display', isPrimary: false, resourceId: 'reused' };
    const saved = { ...existing, display: 'Updated display', isPrimary: true };
    const concurrent = { code: 'NEW', display: 'Different Condition', isPrimary: false, resourceId: 'concurrent' };
    const later = { code: 'LATER', display: 'Later diagnosis', isPrimary: false, resourceId: 'later' };
    mockChartData.diagnosis = [previous];
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, {
      procedureType: 'Test procedure',
      diagnoses: [{ code: 'NEW', display: 'New diagnosis', isPrimary: false }],
    });
    mockSaveChartData
      .mockImplementationOnce(async () => {
        mockChartData.diagnosis = [previous, existing, concurrent];
        return { chartData: { diagnosis: [saved] } };
      })
      .mockImplementationOnce(async () => {
        mockChartData.diagnosis = [...(mockChartData.diagnosis ?? []), later];
        return {
          chartData: { procedures: [{ resourceId: 'procedure' }] },
          deletedDiagnosisIds: cleanup ? ['previous'] : [],
        };
      });
    renderComponent();
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    await waitFor(() => expect(mockSaveChartData).toHaveBeenCalledTimes(2));
    expect(mockChartData.diagnosis).toEqual([...(cleanup ? [] : [previous]), saved, concurrent, later]);
  });

  it('reuses a code-only diagnosis from a restored draft if that code is already charted', async () => {
    const user = userEvent.setup();
    mockChartData.diagnosis = [{ code: 'J06.9', display: 'URI', resourceId: 'charted', isPrimary: false }];
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, {
      procedureType: 'Test procedure',
      diagnoses: [{ code: 'J06.9', display: 'URI', isPrimary: false }],
    });
    renderComponent();
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    await waitFor(() => expect(mockSaveChartData).toHaveBeenCalledTimes(2));
    expect(mockSaveChartData.mock.calls[0][0].diagnosis).toEqual([]);
    expect(mockSaveChartData.mock.calls[1][0]).toMatchObject({
      cleanupProcedureDiagnoses: false,
      procedures: [{ diagnoses: [expect.objectContaining({ resourceId: 'charted' })] }],
    });
  });

  it('shows a diagnosis placeholder on a locked procedure with no diagnoses', async () => {
    visitAccess.readOnly = true;
    mockChartData.procedures = [{ resourceId: 'procedure', procedureType: 'Test procedure', diagnoses: [] }];
    render(<ProceduresNew procedureId="procedure" />, { wrapper: createWrapper() });
    expect(await screen.findByText('[diagnosis]')).toBeInTheDocument();
    expect(screen.getByText('[diagnosis]').closest('.MuiTypography-root')).toHaveTextContent('Diagnosis: [diagnosis]');
    expect(screen.queryByRole('button', { name: 'diagnosis (empty)' })).not.toBeInTheDocument();
  });

  it('shows a locked procedure without literal add-action labels', async () => {
    visitAccess.readOnly = true;
    mockChartData.procedures = [
      {
        resourceId: 'procedure',
        procedureType: 'Test procedure',
        diagnoses: [{ resourceId: 'condition', code: 'J06.9', display: 'URI', isPrimary: false }],
      },
    ];
    render(<ProceduresNew procedureId="procedure" />, { wrapper: createWrapper() });
    expect(await screen.findByText(/URI J06.9/)).toBeInTheDocument();
    expect(screen.queryByTestId(dataTestIds.documentProcedurePage.addDiagnosis)).not.toBeInTheDocument();
    expect(screen.queryByText('[+ another]')).not.toBeInTheDocument();
    expect(screen.queryByText('[+ technique]')).not.toBeInTheDocument();
  });

  it('links an existing visit Condition selected through search instead of creating a copy', async () => {
    const user = userEvent.setup();
    mockChartData.diagnosis = [{ code: 'J06.9', display: 'URI', resourceId: 'existing-condition', isPrimary: true }];
    mockSearchCodes.codes = [{ code: 'J06.9', display: 'URI' }];
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, { procedureType: 'Test procedure' });
    renderComponent();
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.addDiagnosis));
    await user.type(screen.getByRole('combobox', { name: 'Dx' }), 'URI');
    await user.click(await screen.findByRole('option', { name: 'J06.9 URI' }));
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    await waitFor(() => expect(mockSaveChartData).toHaveBeenCalledTimes(2));
    expect(mockSaveChartData.mock.calls[0][0].diagnosis).toEqual([]);
    expect(mockSaveChartData.mock.calls[1][0].procedures[0].diagnoses).toEqual([
      expect.objectContaining({ resourceId: 'existing-condition', code: 'J06.9' }),
    ]);
  });
  it('records origin for a genuinely new diagnosis and preserves newly saved diagnoses when old ones are cleaned up', async () => {
    const user = userEvent.setup();
    const previous = { code: 'OLD', display: 'Previous', isPrimary: false, resourceId: 'previous' };
    mockChartData.diagnosis = [previous];
    mockChartData.procedures = [{ resourceId: 'procedure', procedureType: 'Test procedure', diagnoses: [previous] }];
    mockSearchCodes.codes = [{ code: 'J06.9', display: 'URI' }];
    mockSaveChartData
      .mockResolvedValueOnce({
        chartData: {
          diagnosis: [{ code: 'J06.9', display: 'URI', isPrimary: false, resourceId: 'new', addedViaProcedure: true }],
        },
      })
      .mockResolvedValueOnce({
        chartData: { procedures: [{ resourceId: 'procedure' }] },
        deletedDiagnosisIds: ['previous'],
      });
    render(<ProceduresNew procedureId="procedure" />, { wrapper: createWrapper() });
    await user.click(await screen.findByRole('button', { name: 'Remove OLD' }));
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.addDiagnosis));
    await user.type(screen.getByRole('combobox', { name: 'Dx' }), 'URI');
    await user.click(await screen.findByRole('option', { name: 'J06.9 URI' }));
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    await waitFor(() => expect(mockSaveChartData).toHaveBeenCalledTimes(2));
    expect(mockSaveChartData.mock.calls[0][0].diagnosis[0]).toMatchObject({ code: 'J06.9', addedViaProcedure: true });
    expect(mockChartData.diagnosis).toEqual([expect.objectContaining({ resourceId: 'new' })]);
    expect(mockDeleteChartData).not.toHaveBeenCalled();
  });
});

describe('ProceduresNew — EKG save and reopen', () => {
  const EKG_FACTS = {
    component: 'tracing and report',
    rate: 72,
    qt: 380,
    qtc: 430,
    qtcMethod: 'manual',
    conduction: ['normal'],
  };
  const INTERPRETATION_KEYS = ['rhythm', 'axis', 'stt', 'otherFindings', 'comparison', 'impression'];

  it('saves an incomplete EKG with its typed QTc and method, and nothing it was not given', async () => {
    const user = userEvent.setup();
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, { procedureType: 'EKG', structuredFacts: EKG_FACTS });
    renderComponent();
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    await waitFor(() => expect(mockSaveChartData).toHaveBeenCalledTimes(2));
    const saved = mockSaveChartData.mock.calls[1][0].procedures[0].structuredFacts;
    expect(saved).toMatchObject(EKG_FACTS);
    for (const key of ['pr', 'qrs', 'axisDegrees', ...INTERPRETATION_KEYS]) expect(saved[key], key).toBeUndefined();
  });

  it('reopens a saved EKG with its QTc and method, and an older one with the new fields empty', async () => {
    const user = userEvent.setup();
    mockChartData.procedures = [
      { resourceId: 'ekg-new', procedureType: 'EKG', structuredFacts: EKG_FACTS },
      { resourceId: 'ekg-old', procedureType: 'EKG', structuredFacts: { component: 'tracing and report', count: 1 } },
    ];
    const { unmount } = render(<ProceduresNew procedureId="ekg-new" />, { wrapper: createWrapper() });
    expect(await screen.findByRole('spinbutton', { name: 'QTc (ms)' })).toHaveValue(430);
    expect(
      within(screen.getByTestId(dataTestIds.documentProcedurePage.ekgTile('qtc'))).getByText('manual')
    ).toBeInTheDocument();
    unmount();

    render(<ProceduresNew procedureId="ekg-old" />, { wrapper: createWrapper() });
    for (const name of ['Rate (bpm)', 'QT (ms)', 'QTc (ms)'])
      expect(await screen.findByRole('spinbutton', { name })).toHaveValue(null);
    expect(screen.getByRole('button', { name: 'rhythm (empty)' })).toBeInTheDocument();
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    await waitFor(() => expect(mockSaveChartData).toHaveBeenCalledTimes(2));
    const saved = mockSaveChartData.mock.calls[1][0].procedures[0].structuredFacts;
    expect(saved).toMatchObject({ component: 'tracing and report', count: 1 });
    for (const key of ['rate', 'qt', 'qtc', 'qtcMethod', 'conduction', ...INTERPRETATION_KEYS])
      expect(saved[key], key).toBeUndefined();
  });

  it('saves the axis corrected from a reminder and reopens it without the reminder', async () => {
    const user = userEvent.setup();
    const facts = { ...EKG_FACTS, axisDegrees: -45, axis: 'normal', impression: 'otherwise normal EKG' };
    useProcedureStore.getState().setDraft(ENCOUNTER_ID, { procedureType: 'EKG', structuredFacts: facts });
    const { unmount } = renderComponent();
    const reminders = screen.getByTestId(dataTestIds.documentProcedurePage.ekgReminders);
    await user.click(within(reminders).getByRole('button', { name: 'Set axis to left axis deviation' }));
    expect(screen.queryByTestId(dataTestIds.documentProcedurePage.ekgReminders)).not.toBeInTheDocument();
    await user.click(screen.getByTestId(dataTestIds.documentProcedurePage.saveButton));
    await waitFor(() => expect(mockSaveChartData).toHaveBeenCalledTimes(2));
    const saved = mockSaveChartData.mock.calls[1][0].procedures[0].structuredFacts;
    expect(saved).toMatchObject({ ...facts, axis: 'left axis deviation' });
    unmount();

    mockChartData.procedures = [{ resourceId: 'ekg-axis', procedureType: 'EKG', structuredFacts: saved }];
    render(<ProceduresNew procedureId="ekg-axis" />, { wrapper: createWrapper() });
    expect(await screen.findByRole('spinbutton', { name: 'Axis (°)' })).toHaveValue(-45);
    expect(screen.getByRole('button', { name: 'axis: left axis deviation' })).toBeInTheDocument();
    expect(screen.queryByTestId(dataTestIds.documentProcedurePage.ekgReminders)).not.toBeInTheDocument();
  });
});
