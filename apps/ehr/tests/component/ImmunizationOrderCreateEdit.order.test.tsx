import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ─── Mocks (must come before component imports) ─────────────────────────────

const { createUpdateOrder, navigate, accessibility, quickPicks } = vi.hoisted(() => ({
  createUpdateOrder: vi.fn(),
  navigate: vi.fn(),
  accessibility: { isAppointmentReadOnly: false },
  quickPicks: {
    list: [
      {
        id: 'qp-1',
        name: 'Adult booster',
        vaccine: { id: '115', name: 'Tdap' },
        dose: '0.5',
        units: 'ml',
        manufacturer: 'Sanofi Pasteur',
        mvx: 'PMC',
        cvx: '999',
        lot: 'QP-LOT',
        expDate: '2027-01-31',
        ndc: '49281-0400-10',
        cptCodes: [{ code: '90715', display: 'Tdap' }],
      },
    ],
  },
}));

// An order as get-immunization-orders returns it, with a manufacturer and MVX code typed before the MVX list.
const SAVED_ORDER = vi.hoisted(() => ({
  orders: [
    {
      id: 'order-1',
      status: 'pending',
      encounterId: 'enc-1',
      details: {
        medication: { id: '03', name: 'MMR' },
        dose: '0.5',
        units: 'ml',
        orderedProvider: { id: 'prov-2', name: 'Dr. Other' },
        orderedDateTime: '2026-11-09T10:00:00Z',
        manufacturer: 'example',
      },
      administrationDetails: {
        lot: 'L-42',
        expDate: '',
        mvx: '1111fff',
        cvx: '03',
        cptCodes: [],
        ndc: '',
        administeredProvider: { id: '', name: '' },
        administeredDateTime: '',
      },
    },
  ],
}));

const LEGACY_ORDER = vi.hoisted(() => ({
  id: 'order-legacy',
  status: 'pending',
  encounterId: 'enc-1',
  details: {
    medication: { id: 'a3f1c2d4-0000-4000-8000-000000000001', name: 'Tdap (Adacel/Boostrix)' },
    dose: '0.5',
    units: 'ml',
    orderedProvider: { id: 'prov-2', name: 'Dr. Other' },
    orderedDateTime: '2026-11-09T10:00:00Z',
  },
  administrationDetails: {
    lot: '',
    expDate: '',
    mvx: '',
    cvx: '115',
    cptCodes: [],
    ndc: '',
    administeredProvider: { id: '', name: '' },
    administeredDateTime: '',
  },
}));

const TDAP_ORDERS = vi.hoisted(() =>
  [
    { id: 'order-tdap-a', manufacturer: undefined, mvx: '' },
    { id: 'order-tdap-b', manufacturer: 'Sanofi Pasteur', mvx: 'PMC' },
  ].map(({ id, manufacturer, mvx }) => ({
    id,
    status: 'pending',
    encounterId: 'enc-1',
    details: {
      medication: { id: '115', name: 'Tdap' },
      dose: '0.5',
      units: 'ml',
      orderedProvider: { id: 'prov-2', name: 'Dr. Other' },
      orderedDateTime: '2026-11-09T10:00:00Z',
      manufacturer,
    },
    administrationDetails: {
      lot: '',
      expDate: '',
      mvx,
      cvx: '115',
      cptCodes: [],
      ndc: '00006-4681-00',
      administeredProvider: { id: '', name: '' },
      administeredDateTime: '',
    },
  }))
);

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate, useParams: () => ({ id: 'appt-1' }) };
});

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));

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
vi.mock('../../src/components/dialogs/AppDialog', () => ({ AppDialog: () => <div /> }));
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
    mergedQuickPicks: quickPicks.list,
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

vi.mock('../../src/features/visits/in-person/hooks/useImmunization', () => {
  const savedOrders = { orders: [...SAVED_ORDER.orders, LEGACY_ORDER, ...TDAP_ORDERS] };
  return {
    useCancelImmunizationOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useCreateUpdateImmunizationOrder: () => ({ mutateAsync: createUpdateOrder, isPending: false }),
    useGetImmunizationOrders: ({ orderId }: { orderId?: string }) => ({
      data: orderId ? savedOrders : undefined,
      isLoading: false,
    }),
  };
});

// The sentences are the real ones; only what they load is stubbed.
vi.mock('src/features/immunization/hooks/useImmunizationDiagnosisOptions', () => ({
  useImmunizationDiagnosisOptions: () => [],
}));
vi.mock('src/components/input/EmployeeSelectInput', () => ({
  useEmployeeOptions: () => ({ options: [{ id: 'prov-1', name: 'Dr. Test' }], isLoading: false }),
}));
vi.mock('src/components/input/CptCodesInput', () => ({ CptCodesInput: () => <div /> }));

import { dataTestIds } from '../../src/constants/data-test-ids';
import { TYPED_NDC_LOOKUP_DELAY_MS } from '../../src/features/immunization/hooks/useTypedNdcLookup';
import { ImmunizationOrderCreateEdit } from '../../src/features/immunization/pages/ImmunizationOrderCreateEdit';
import { usePendingQuickPick } from '../../src/hooks/usePendingQuickPick';
import { useCommandPaletteStore } from '../../src/state/command-palette.store';
import { useImmunizationOrderStore } from '../../src/state/draft-data.store';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const orderButton = (): HTMLElement => screen.getByTestId(dataTestIds.orderVaccinePage.orderVaccineButton);

const pickVaccine = async (user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> => {
  await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
  await user.type(screen.getByRole('combobox', { name: 'Immunization' }), name);
  await user.click(within(screen.getByRole('listbox', { name: 'Vaccines' })).getByRole('option', { name }));
};

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('ImmunizationOrderCreateEdit — ordering', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createUpdateOrder.mockResolvedValue({ orderId: 'order-new' });
    accessibility.isAppointmentReadOnly = false;
    useImmunizationOrderStore.setState({ draftsByEncounterId: {} });
  });

  it('opens with the current provider as Ordered by, Administration collapsed and the safety alert', () => {
    render(<ImmunizationOrderCreateEdit />);

    expect(screen.getByRole('heading', { name: 'Immunizations' })).toBeInTheDocument();
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.orderedBy)).toHaveTextContent('Dr. Test');
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle)).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(screen.getByText(/Vaccine orders do not automatically check for patient allergies/)).toBeInTheDocument();
    expect(orderButton()).toHaveTextContent('Order Immunization');
    // a default is not a change of the user's
    expect(useImmunizationOrderStore.getState().hasDraft('enc-1')).toBe(false);
  });

  it('does not order while the immunization, dose or units are missing, and says which', async () => {
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await user.click(orderButton());

    expect(createUpdateOrder).not.toHaveBeenCalled();
    expect(screen.getByText('Pick the immunization. Enter the dose. Pick the units.')).toBeInTheDocument();
  });

  it('orders the vaccine with its dose and units alone, and sends no CVX code', async () => {
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await pickVaccine(user, 'Tdap');
    await user.type(screen.getByTestId(dataTestIds.orderVaccinePage.dose), '0.5');
    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.units));
    await user.click(screen.getByRole('option', { name: 'mL' }));
    expect(useImmunizationOrderStore.getState().hasDraft('enc-1')).toBe(true);
    await user.click(orderButton());

    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(createUpdateOrder).toHaveBeenCalledTimes(1);
    expect(createUpdateOrder).toHaveBeenCalledWith({
      encounterId: 'enc-1',
      orderId: undefined,
      details: {
        medication: { id: '115', name: 'Tdap' },
        dose: '0.5',
        units: 'ml',
        orderedProvider: { id: 'prov-1', name: 'Dr. Test' },
      },
      administrationDetails: {},
    });
    expect(useImmunizationOrderStore.getState().hasDraft('enc-1')).toBe(false);
  });

  it('does not order while a date is half-typed, and orders once it is finished', async () => {
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);
    await pickVaccine(user, 'Tdap');
    await user.type(screen.getByTestId(dataTestIds.orderVaccinePage.dose), '0.5');
    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.units));
    await user.click(screen.getByRole('option', { name: 'mL' }));
    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle));
    const expiry = screen.getByTestId(dataTestIds.vaccineDetailsPage.expiredDate);

    // "30" is the year 30, which used to be sent and turned down by the server
    await user.click(expiry);
    await user.keyboard('010130');
    await user.click(orderButton());

    expect(createUpdateOrder).not.toHaveBeenCalled();
    expect(screen.getByText('Finish entering the expiration date.')).toBeInTheDocument();

    // the year is picked, emptied and typed again
    await user.click(expiry);
    await user.keyboard('{ArrowRight}{ArrowRight}{Backspace}2030');
    expect(expiry).toHaveValue('01/01/2030');
    await user.click(orderButton());

    await waitFor(() => expect(createUpdateOrder).toHaveBeenCalledTimes(1));
    expect(createUpdateOrder.mock.calls[0][0].administrationDetails).toEqual({ expDate: '2030-01-01' });
  });

  it('fills the order and its administration details from a quick pick picked in the immunization menu', async () => {
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
    await user.click(
      within(screen.getByRole('listbox', { name: 'Quick picks' })).getByRole('option', { name: 'Adult booster' })
    );
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine)).toHaveTextContent('Tdap');
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.administrationSummary)).toHaveTextContent(
      /Lot QP-LOT .* NDC 49281-0400-10 · Sanofi Pasteur · CPT 90715/
    );
    await user.click(orderButton());

    await waitFor(() => expect(createUpdateOrder).toHaveBeenCalledTimes(1));
    expect(createUpdateOrder.mock.calls[0][0]).toEqual({
      encounterId: 'enc-1',
      orderId: undefined,
      details: {
        medication: { id: '115', name: 'Tdap' },
        dose: '0.5',
        units: 'ml',
        manufacturer: 'Sanofi Pasteur',
        orderedProvider: { id: 'prov-1', name: 'Dr. Test' },
      },
      administrationDetails: {
        lot: 'QP-LOT',
        expDate: '2027-01-31',
        mvx: 'PMC',
        ndc: '49281-0400-10',
        cptCodes: [{ code: '90715', display: 'Tdap' }],
      },
    });
  });

  it('keeps the form and the draft when the order cannot be saved', async () => {
    createUpdateOrder.mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
    await user.click(screen.getByRole('option', { name: 'Adult booster' }));
    await user.click(orderButton());

    await waitFor(() => expect(createUpdateOrder).toHaveBeenCalledTimes(1));
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine)).toHaveTextContent('Tdap');
    expect(useImmunizationOrderStore.getState().hasDraft('enc-1')).toBe(true);
    expect(orderButton()).toBeEnabled();
  });

  it('edits an order without quick picks, and saves a manufacturer typed before the MVX list as it was', async () => {
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit orderId="order-1" />);

    expect(screen.getByRole('heading', { name: 'Edit Immunization Order' })).toBeInTheDocument();
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine)).toHaveTextContent('MMR');
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.orderedBy)).toHaveTextContent('Dr. Other');
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.administrationSummary)).toHaveTextContent(
      'Lot L-42 · example (MVX 1111fff)'
    );
    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
    expect(screen.queryByRole('listbox', { name: 'Quick picks' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');

    await user.clear(screen.getByTestId(dataTestIds.orderVaccinePage.dose));
    await user.type(screen.getByTestId(dataTestIds.orderVaccinePage.dose), '1');
    expect(orderButton()).toHaveTextContent('Save changes');
    await user.click(orderButton());

    await waitFor(() => expect(createUpdateOrder).toHaveBeenCalledTimes(1));
    expect(createUpdateOrder.mock.calls[0][0]).toEqual({
      encounterId: 'enc-1',
      orderId: 'order-1',
      details: {
        medication: { id: '03', name: 'MMR' },
        dose: '1',
        units: 'ml',
        orderedProvider: { id: 'prov-2', name: 'Dr. Other' },
        manufacturer: 'example',
      },
      administrationDetails: { lot: 'L-42', mvx: '1111fff' },
    });
    expect(useImmunizationOrderStore.getState().hasDraft('enc-1')).toBe(false);
  });

  it('lets nothing be changed or ordered on a read-only visit', () => {
    accessibility.isAppointmentReadOnly = true;
    render(<ImmunizationOrderCreateEdit />);

    expect(orderButton()).toBeDisabled();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
  });
});

describe('ImmunizationOrderCreateEdit — an NDC typed on an order', () => {
  let user: ReturnType<typeof userEvent.setup>;
  const ndcBlank = (): HTMLInputElement => screen.getByTestId(dataTestIds.vaccineDetailsPage.ndcCode);
  const typeNdc = async (ndc: string): Promise<void> => {
    await user.type(ndcBlank(), ndc, { initialSelectionStart: 0, initialSelectionEnd: ndcBlank().value.length });
    await act(() => vi.advanceTimersByTimeAsync(600));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    accessibility.isAppointmentReadOnly = false;
    useImmunizationOrderStore.setState({ draftsByEncounterId: {} });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('is compared with the vaccine of the list the order was placed with', async () => {
    render(<ImmunizationOrderCreateEdit orderId="order-1" />);
    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle));

    await typeNdc('58160-0842-11');

    expect(screen.getByTestId(dataTestIds.vaccineDetailsPage.ndcMismatch)).toHaveTextContent(
      'NDC 58160-0842-11 is Tdap, not MMR. Check the box.'
    );
  });

  it('is compared with the CVX code recorded with an order placed before the vaccine list', async () => {
    render(<ImmunizationOrderCreateEdit orderId="order-legacy" />);
    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle));

    await typeNdc('58160-0842-11');
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.manufacturer)).toHaveTextContent('GlaxoSmithKline');
    expect(screen.queryByTestId(dataTestIds.vaccineDetailsPage.ndcMismatch)).not.toBeInTheDocument();

    await typeNdc('00006-4681-00');
    expect(screen.getByTestId(dataTestIds.vaccineDetailsPage.ndcMismatch)).toHaveTextContent(
      'NDC 00006-4681-00 is MMR, not Tdap (Adacel/Boostrix). Check the box.'
    );
  });

  it('is not compared with the recorded CVX code on a new order', async () => {
    render(<ImmunizationOrderCreateEdit />);
    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle));

    await typeNdc('00006-4681-00');

    expect(screen.queryByTestId(dataTestIds.vaccineDetailsPage.ndcMismatch)).not.toBeInTheDocument();
  });

  it('keeps nothing of its own in the draft saved or the order sent', async () => {
    render(<ImmunizationOrderCreateEdit />);
    await pickVaccine(user, 'Tdap');
    await user.type(screen.getByTestId(dataTestIds.orderVaccinePage.dose), '0.5');
    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.units));
    await user.click(screen.getByRole('option', { name: 'mL' }));
    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle));

    await typeNdc('58160-0842-11');
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.manufacturer)).toHaveTextContent('GlaxoSmithKline');
    const draft = useImmunizationOrderStore.getState().getDraft('enc-1');
    const persisted = sessionStorage.getItem('immunization-order-draft') ?? '';
    await user.click(orderButton());

    await waitFor(() => expect(createUpdateOrder).toHaveBeenCalledTimes(1));
    const request = createUpdateOrder.mock.calls[0][0];
    expect(request.administrationDetails).toEqual({ ndc: '58160-0842-11', mvx: 'SKB' });
    expect(draft.administrationDetails).toMatchObject({ ndc: '58160-0842-11', mvx: 'SKB' });
    expect(persisted).toContain('58160-0842-11');
    expect(persisted).not.toMatch(/typedNdc|manufacturerSource/);
    for (const sent of [draft, draft.administrationDetails, request, request.details, request.administrationDetails]) {
      expect(sent).not.toHaveProperty('typedNdc');
      expect(sent).not.toHaveProperty('manufacturerSource');
    }
  });
});

describe('ImmunizationOrderCreateEdit — the page moving on to another order', () => {
  let user: ReturnType<typeof userEvent.setup>;
  const MMR_NDC = '00006-4681-00';
  const BOOSTRIX_NDC = '58160-0842-11';
  const ndcBlank = (): HTMLInputElement => screen.getByTestId(dataTestIds.vaccineDetailsPage.ndcCode);
  const warning = (): HTMLElement | null => screen.queryByTestId(dataTestIds.vaccineDetailsPage.ndcMismatch);
  const manufacturer = (): HTMLElement => screen.getByTestId(dataTestIds.orderVaccinePage.manufacturer);
  const retypeNdc = (ndc: string): Promise<void> =>
    user.type(ndcBlank(), ndc, { initialSelectionStart: 0, initialSelectionEnd: ndcBlank().value.length });
  const waitMs = (ms: number): Promise<void> => act(() => vi.advanceTimersByTimeAsync(ms));
  const openOrderA = (): { moveTo: (orderId?: string) => void } => {
    const { rerender } = render(<ImmunizationOrderCreateEdit orderId="order-tdap-a" />);
    return { moveTo: (orderId) => rerender(<ImmunizationOrderCreateEdit orderId={orderId} />) };
  };
  const applyPendingQuickPicks = async (): Promise<void> => {
    const { usePendingQuickPick: actualUsePendingQuickPick } = await vi.importActual<
      typeof import('../../src/hooks/usePendingQuickPick')
    >('../../src/hooks/usePendingQuickPick');
    vi.mocked(usePendingQuickPick).mockImplementation(actualUsePendingQuickPick);
  };
  const openNewOrderFromCommandPalette = (moveTo: (orderId?: string) => void): void =>
    act(() => {
      useCommandPaletteStore.getState().setPendingQuickPick({
        category: 'immunizations',
        itemId: 'qp-mmr-box',
        payload: { name: 'Tdap from an MMR box', vaccine: { id: '115', name: 'Tdap' }, ndc: MMR_NDC, mvx: 'PMC' },
      });
      moveTo(undefined);
    });

  beforeEach(() => {
    vi.clearAllMocks();
    createUpdateOrder.mockResolvedValue({ orderId: 'order-tdap-b' });
    accessibility.isAppointmentReadOnly = false;
    useImmunizationOrderStore.setState({ draftsByEncounterId: {} });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  });

  afterEach(() => {
    cleanup();
    vi.mocked(usePendingQuickPick).mockReset();
    useCommandPaletteStore.setState({ pendingQuickPick: null });
    vi.useRealTimers();
  });

  it('drops an NDC typed on the order shown before while typing pauses, though the next has the same vaccine and NDC', async () => {
    const { moveTo } = openOrderA();
    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle));
    await retypeNdc(MMR_NDC);

    moveTo('order-tdap-b');
    await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);

    expect(ndcBlank()).toHaveValue(MMR_NDC);
    expect(manufacturer()).toHaveTextContent('Sanofi Pasteur');
    expect(warning()).not.toBeInTheDocument();
    await user.click(orderButton());
    await waitFor(() => expect(createUpdateOrder).toHaveBeenCalledTimes(1));
    expect(createUpdateOrder.mock.calls[0][0]).toEqual({
      encounterId: 'enc-1',
      orderId: 'order-tdap-b',
      details: {
        medication: { id: '115', name: 'Tdap' },
        dose: '0.5',
        units: 'ml',
        orderedProvider: { id: 'prov-2', name: 'Dr. Other' },
        manufacturer: 'Sanofi Pasteur',
      },
      administrationDetails: { mvx: 'PMC', ndc: MMR_NDC },
    });
  });

  it('drops the warning about a package identified on the order shown before, though the next has the same vaccine and NDC', async () => {
    const { moveTo } = openOrderA();
    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle));
    await retypeNdc(MMR_NDC);
    await waitMs(TYPED_NDC_LOOKUP_DELAY_MS);
    expect(warning()).toHaveTextContent('NDC 00006-4681-00 is MMR, not Tdap. Check the box.');

    moveTo('order-tdap-b');

    expect(warning()).not.toBeInTheDocument();
    await pickVaccine(user, 'MMR');
    await pickVaccine(user, 'Tdap');
    expect(warning()).not.toBeInTheDocument();
    await retypeNdc(MMR_NDC);
    await waitMs(TYPED_NDC_LOOKUP_DELAY_MS);
    expect(warning()).toHaveTextContent('NDC 00006-4681-00 is MMR, not Tdap. Check the box.');
  });

  it('leaves the manufacturer of the next order alone after a lookup filled one on the order shown before', async () => {
    const { moveTo } = openOrderA();
    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle));
    await retypeNdc(BOOSTRIX_NDC);
    await waitMs(TYPED_NDC_LOOKUP_DELAY_MS);
    expect(manufacturer()).toHaveTextContent('GlaxoSmithKline');

    moveTo('order-tdap-b');
    await user.clear(ndcBlank());
    expect(manufacturer()).toHaveTextContent('Sanofi Pasteur');
    await user.type(ndcBlank(), '5816084211');
    await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);

    expect(manufacturer()).toHaveTextContent('Sanofi Pasteur');
  });

  it.each([
    ['while typing pauses', 0],
    ['after the package was identified', TYPED_NDC_LOOKUP_DELAY_MS],
  ])(
    'drops an NDC typed on an order %s when a quick pick picked from the command palette opens a new order',
    async (_when, pause) => {
      await applyPendingQuickPicks();
      const { moveTo } = openOrderA();
      await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle));
      await retypeNdc(MMR_NDC);
      await waitMs(pause);

      openNewOrderFromCommandPalette(moveTo);
      await waitMs(100);
      expect(screen.getByRole('heading', { name: 'Order Immunization' })).toBeInTheDocument();
      expect(ndcBlank()).toHaveValue(MMR_NDC);
      await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);

      expect(warning()).not.toBeInTheDocument();
      expect(manufacturer()).toHaveTextContent('Sanofi Pasteur');
      await pickVaccine(user, 'MMR');
      await pickVaccine(user, 'Tdap');
      expect(warning()).not.toBeInTheDocument();
      expect(manufacturer()).toHaveTextContent('Sanofi Pasteur');
    }
  );

  describe('a new order opened from the command palette, before its quick pick is applied', () => {
    const typeNdcOnOrderA = (ndc: string): { moveTo: (orderId?: string) => void } => {
      const opened = openOrderA();
      fireEvent.click(screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle));
      fireEvent.change(ndcBlank(), { target: { value: '' } });
      fireEvent.change(ndcBlank(), { target: { value: ndc } });
      return opened;
    };

    beforeEach(async () => {
      await applyPendingQuickPicks();
      vi.useFakeTimers();
    });

    it('no longer warns about the package identified on the order shown before', async () => {
      const { moveTo } = typeNdcOnOrderA(MMR_NDC);
      await waitMs(TYPED_NDC_LOOKUP_DELAY_MS);
      expect(warning()).toHaveTextContent('NDC 00006-4681-00 is MMR, not Tdap. Check the box.');

      openNewOrderFromCommandPalette(moveTo);

      expect(screen.getByRole('heading', { name: 'Order Immunization' })).toBeInTheDocument();
      expect(warning()).not.toBeInTheDocument();
      await waitMs(99);
      expect(manufacturer()).not.toHaveTextContent('Sanofi Pasteur');
      expect(warning()).not.toBeInTheDocument();
    });

    it.each([
      ['warning about a package of another vaccine', MMR_NDC],
      ['filling the manufacturer of a package of the vaccine', BOOSTRIX_NDC],
    ])('keeps a lookup still pending on the order shown before from %s', async (_what, ndc) => {
      const { moveTo } = typeNdcOnOrderA(ndc);
      await waitMs(TYPED_NDC_LOOKUP_DELAY_MS - 50);

      openNewOrderFromCommandPalette(moveTo);
      await waitMs(60);

      expect(manufacturer()).not.toHaveTextContent('Sanofi Pasteur');
      expect(warning()).not.toBeInTheDocument();
      expect(manufacturer()).not.toHaveTextContent('GlaxoSmithKline');
      await waitMs(40);
      expect(manufacturer()).toHaveTextContent('Sanofi Pasteur');
      expect(warning()).not.toBeInTheDocument();
    });
  });
});
