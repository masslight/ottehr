// The order page with externally administered immunizations: the add button, the save button's label and one save
// that both orders and records.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ─── Mocks (must come before component imports) ─────────────────────────────

const { createUpdateOrder, recordExternal, navigate, enqueueSnackbar, accessibility } = vi.hoisted(() => ({
  createUpdateOrder: vi.fn(),
  recordExternal: vi.fn(),
  navigate: vi.fn(),
  enqueueSnackbar: vi.fn(),
  accessibility: { isAppointmentReadOnly: false },
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate, useParams: () => ({ id: 'appt-1' }) };
});

vi.mock('notistack', () => ({ enqueueSnackbar }));

vi.mock('../../src/hooks/useEvolveUser', () => ({
  default: () => ({
    hasRole: (roles: string[]) => roles.includes('Provider'),
    profile: 'Practitioner/prov-1',
    userName: 'Dr. Test',
  }),
}));

vi.mock('../../src/hooks/useCommandPaletteSource', () => ({ useCommandPaletteSource: vi.fn() }));
vi.mock('../../src/hooks/usePendingQuickPick', () => ({ usePendingQuickPick: vi.fn() }));

vi.mock('../../src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => accessibility,
}));

vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({ resources: { encounter: { id: 'enc-1' }, patient: { id: 'pat-1' } } }),
}));

vi.mock('../../src/features/visits/in-person/components/RoundedButton', () => ({
  ButtonRounded: ({ children, onClick }: any) => <button onClick={onClick}>{children}</button>,
}));
vi.mock('../../src/components/AccordionCard', () => ({
  AccordionCard: ({ children }: any) => <div>{children}</div>,
}));
vi.mock('../../src/components/BaseBreadcrumbs', () => ({ BaseBreadcrumbs: () => <div /> }));
vi.mock('../../src/components/dialogs/CustomDialog', () => ({ CustomDialog: () => <div /> }));
vi.mock('../../src/features/visits/in-person/components/medication-administration/PageHeader', () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock('../../src/features/visits/shared/components/QuickPickSaveDialogs', () => ({
  QuickPickSaveDialogs: () => <div />,
}));
vi.mock('../../src/features/immunization/components/OrderHistoryTable', () => ({
  OrderHistoryTable: () => <div />,
}));

vi.mock('../../src/features/immunization/hooks/useImmunizationQuickPickManagement', () => ({
  useImmunizationQuickPickManagement: () => ({
    mergedQuickPicks: [],
    mergedQuickPicksLoading: false,
    quickPickDialogOpen: false,
    setQuickPickDialogOpen: vi.fn(),
    quickPickName: '',
    setQuickPickName: vi.fn(),
    existingQuickPicks: [],
    quickPickSaving: false,
    openQuickPickDialog: vi.fn(),
    onSaveAsQuickPick: vi.fn(),
  }),
}));

vi.mock('../../src/features/visits/in-person/hooks/useImmunization', () => ({
  useCancelImmunizationOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateUpdateImmunizationOrder: () => ({ mutateAsync: createUpdateOrder, isPending: false }),
  useRecordExternalImmunization: () => ({ mutateAsync: recordExternal, isPending: false }),
  useGetImmunizationOrders: () => ({ data: undefined, isLoading: false }),
}));

// The sentences are the real ones; only what they load is stubbed.
vi.mock('src/features/immunization/hooks/useImmunizationDiagnosisOptions', () => ({
  useImmunizationDiagnosisOptions: () => [],
}));
vi.mock('src/components/input/EmployeeSelectInput', () => ({
  useEmployeeOptions: () => ({ options: [{ id: 'prov-1', name: 'Dr. Test' }], isLoading: false }),
}));
vi.mock('src/components/input/CptCodesInput', () => ({ CptCodesInput: () => <div /> }));

import { dataTestIds } from '../../src/constants/data-test-ids';
import { ExternalImmunizationLineDraft } from '../../src/features/immunization/components/externalImmunizationLine';
import { ImmunizationOrderCreateEdit } from '../../src/features/immunization/pages/ImmunizationOrderCreateEdit';
import { useImmunizationOrderStore } from '../../src/state/draft-data.store';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const ENCOUNTER_ID = 'enc-1';
const PROVIDER = { id: 'prov-1', name: 'Dr. Test' };
const TDAP = { id: '115', name: 'Tdap' };
const MMR = { id: '03', name: 'MMR' };
const HEP_B = { id: '08', name: 'Hep B, adolescent or pediatric' };

const orderButton = (): HTMLElement => screen.getByTestId(dataTestIds.orderVaccinePage.orderVaccineButton);
const addExternal = (): HTMLElement => screen.getByTestId(dataTestIds.orderVaccinePage.addExternalButton);
const externalLines = (): HTMLElement[] => screen.queryAllByTestId(dataTestIds.orderVaccinePage.externalLine);

const externalDraft = (
  vaccine: { id: string; name: string } | undefined,
  external: ExternalImmunizationLineDraft['external'] = {}
): ExternalImmunizationLineDraft => ({
  details: vaccine ? { medication: vaccine } : {},
  administrationDetails: {},
  external,
});

/** What the page starts from: an order in progress and the external lines already on it. */
const seedDraft = (
  order: { medication?: { id: string; name: string }; dose?: string; units?: string } = {},
  ...lines: ExternalImmunizationLineDraft[]
): void => {
  useImmunizationOrderStore.getState().setDraft(ENCOUNTER_ID, { ...order, externalLines: lines });
};

const VALID_ORDER = { medication: TDAP, dose: '0.5', units: 'ml' };

const pickExternalVaccine = async (
  user: ReturnType<typeof userEvent.setup>,
  line: HTMLElement,
  name: string
): Promise<void> => {
  await user.click(within(line).getByTestId(dataTestIds.orderVaccinePage.externalVaccine));
  await user.type(screen.getByRole('combobox', { name: 'Immunization' }), name);
  await user.click(within(screen.getByRole('listbox', { name: 'Vaccines' })).getByRole('option', { name }));
};

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('ImmunizationOrderCreateEdit — externally administered immunizations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createUpdateOrder.mockResolvedValue({ orderId: 'order-1' });
    recordExternal.mockResolvedValue({ immunizationId: 'imm-1' });
    accessibility.isAppointmentReadOnly = false;
    useImmunizationOrderStore.setState({ draftsByEncounterId: {} });
  });

  it('adds an external line under the order form, and the save button counts both kinds', async () => {
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);
    expect(externalLines()).toHaveLength(0);
    expect(orderButton()).toHaveTextContent('Order Immunization');

    await user.click(addExternal());
    // the order form is still there, but nothing was written in it, so only the external dose is saved
    expect(externalLines()).toHaveLength(1);
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine)).toBeInTheDocument();
    expect(orderButton()).toHaveTextContent(/^Record 1 External$/);

    await user.click(addExternal());
    expect(externalLines()).toHaveLength(2);
    expect(orderButton()).toHaveTextContent(/^Record 2 External$/);

    await user.type(screen.getByTestId(dataTestIds.orderVaccinePage.dose), '0.5');
    expect(orderButton()).toHaveTextContent('Order Immunization · Record 2 External');

    await user.click(screen.getByRole('button', { name: 'Remove external immunization 2' }));
    await user.click(screen.getByRole('button', { name: 'Remove external immunization 1' }));
    expect(externalLines()).toHaveLength(0);
    expect(orderButton()).toHaveTextContent(/^Order Immunization$/);
  });

  it('records the external doses alone when the order form is untouched, undated ones without a date', async () => {
    seedDraft(
      {},
      externalDraft(TDAP, { dateGiven: '2026-03-02', place: 'Mercy Pediatrics', source: 'written-record' }),
      externalDraft(HEP_B)
    );
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await user.click(screen.getByRole('button', { name: 'Record 2 External' }));

    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(createUpdateOrder).not.toHaveBeenCalled();
    expect(recordExternal.mock.calls.map(([request]) => request)).toEqual([
      {
        encounterId: ENCOUNTER_ID,
        vaccine: TDAP,
        cvx: '115',
        dateGiven: '2026-03-02',
        place: 'Mercy Pediatrics',
        source: 'written-record',
      },
      { encounterId: ENCOUNTER_ID, vaccine: HEP_B, cvx: '08' },
    ]);
    expect(useImmunizationOrderStore.getState().hasDraft(ENCOUNTER_ID)).toBe(false);
    expect(enqueueSnackbar).not.toHaveBeenCalled();
  });

  it('one save orders the immunization and records the external dose', async () => {
    seedDraft(VALID_ORDER, externalDraft(MMR, { source: 'recall' }));
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await user.click(screen.getByRole('button', { name: 'Order Immunization · Record 1 External' }));

    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(createUpdateOrder).toHaveBeenCalledTimes(1);
    expect(createUpdateOrder.mock.calls[0][0]).toMatchObject({
      encounterId: ENCOUNTER_ID,
      details: { medication: TDAP, dose: '0.5', units: 'ml', orderedProvider: PROVIDER },
    });
    expect(recordExternal).toHaveBeenCalledTimes(1);
    expect(recordExternal).toHaveBeenCalledWith({
      encounterId: ENCOUNTER_ID,
      vaccine: MMR,
      cvx: '03',
      source: 'recall',
    });
    expect(useImmunizationOrderStore.getState().hasDraft(ENCOUNTER_ID)).toBe(false);
    expect(enqueueSnackbar).not.toHaveBeenCalled();
  });

  it('an external line without a vaccine stops the whole save and says so; its date and place are optional', async () => {
    seedDraft(VALID_ORDER, externalDraft(undefined));
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await user.click(orderButton());

    expect(createUpdateOrder).not.toHaveBeenCalled();
    expect(recordExternal).not.toHaveBeenCalled();
    const [line] = externalLines();
    expect(within(line).getByRole('alert')).toHaveTextContent('Pick the immunization.');

    await pickExternalVaccine(user, line, 'MMR');
    await user.click(orderButton());

    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(recordExternal).toHaveBeenCalledWith({ encounterId: ENCOUNTER_ID, vaccine: MMR, cvx: '03' });
  });

  it('an order form that was started but not finished stops the save: nothing is recorded either', async () => {
    seedDraft({ dose: '0.5' }, externalDraft(MMR));
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await user.click(screen.getByRole('button', { name: 'Order Immunization · Record 1 External' }));

    expect(createUpdateOrder).not.toHaveBeenCalled();
    expect(recordExternal).not.toHaveBeenCalled();
    expect(screen.getByText('Pick the immunization. Pick the units.')).toBeInTheDocument();
  });

  it('after a failure part-way only what was not saved is left, so trying again saves nothing twice', async () => {
    seedDraft(VALID_ORDER, externalDraft(MMR), externalDraft(HEP_B));
    recordExternal
      .mockResolvedValueOnce({ immunizationId: 'imm-1' })
      .mockRejectedValueOnce({ message: 'The registry is down' });
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await user.click(screen.getByRole('button', { name: 'Order Immunization · Record 2 External' }));

    await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalledTimes(1));
    expect(enqueueSnackbar.mock.calls[0][0]).toMatch(
      /^The immunization was ordered, 1 of 2 external immunizations recorded\. /
    );
    expect(navigate).not.toHaveBeenCalled();
    // the order and the first external dose left the page; the second is still there, with its draft
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine)).not.toHaveTextContent('Tdap');
    expect(externalLines()).toHaveLength(1);
    expect(externalLines()[0]).toHaveTextContent(/Hep B, adolescent or pediatric administered externally/);
    await waitFor(() =>
      expect(useImmunizationOrderStore.getState().getDraft(ENCOUNTER_ID)).toMatchObject({
        externalLines: [{ details: { medication: HEP_B } }],
      })
    );
    expect(useImmunizationOrderStore.getState().getDraft(ENCOUNTER_ID).medication).toBeUndefined();

    await user.click(screen.getByRole('button', { name: 'Record 1 External' }));

    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(createUpdateOrder).toHaveBeenCalledTimes(1);
    expect(recordExternal).toHaveBeenCalledTimes(3);
    expect(recordExternal.mock.calls[2][0]).toMatchObject({ vaccine: HEP_B });
    expect(useImmunizationOrderStore.getState().hasDraft(ENCOUNTER_ID)).toBe(false);
  });

  it('a failed order records nothing and leaves everything on the page', async () => {
    seedDraft(VALID_ORDER, externalDraft(MMR));
    createUpdateOrder.mockRejectedValueOnce({ message: 'No such encounter' });
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await user.click(orderButton());

    await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalledTimes(1));
    expect(enqueueSnackbar.mock.calls[0][0]).not.toMatch(/was ordered|recorded/);
    expect(recordExternal).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine)).toHaveTextContent('Tdap');
    expect(externalLines()).toHaveLength(1);
  });

  it('keeps the external lines in the draft, and Clear Form removes them', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<ImmunizationOrderCreateEdit />);

    await user.click(addExternal());
    await pickExternalVaccine(user, externalLines()[0], 'MMR');
    await user.type(screen.getByTestId(dataTestIds.orderVaccinePage.externalPlace), 'Mercy Pediatrics');

    await waitFor(() =>
      expect(useImmunizationOrderStore.getState().getDraft(ENCOUNTER_ID).externalLines).toEqual([
        expect.objectContaining({ details: { medication: MMR }, external: { place: 'Mercy Pediatrics' } }),
      ])
    );

    // leaving the page and coming back restores the line
    unmount();
    render(<ImmunizationOrderCreateEdit />);
    expect(externalLines()).toHaveLength(1);
    expect(externalLines()[0]).toHaveTextContent(/MMR administered externally/);
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.externalPlace)).toHaveValue('Mercy Pediatrics');

    await user.click(screen.getByRole('button', { name: 'Clear Form' }));
    expect(externalLines()).toHaveLength(0);
    expect(useImmunizationOrderStore.getState().hasDraft(ENCOUNTER_ID)).toBe(false);
    expect(orderButton()).toHaveTextContent(/^Order Immunization$/);
  });

  it('offers no external lines on a read-only visit or while an order is being edited', () => {
    accessibility.isAppointmentReadOnly = true;
    const { unmount } = render(<ImmunizationOrderCreateEdit />);
    expect(screen.queryByTestId(dataTestIds.orderVaccinePage.addExternalButton)).not.toBeInTheDocument();
    unmount();

    accessibility.isAppointmentReadOnly = false;
    seedDraft({}, externalDraft(MMR));
    render(<ImmunizationOrderCreateEdit orderId="order-1" />);
    expect(screen.queryByTestId(dataTestIds.orderVaccinePage.addExternalButton)).not.toBeInTheDocument();
    expect(externalLines()).toHaveLength(0);
    expect(orderButton()).toHaveTextContent('Save changes');
  });
});
