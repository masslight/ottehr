import { act, render, screen, waitFor, within } from '@testing-library/react';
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

const TDAP = { id: '115', name: 'Tdap', catalogId: 'catalog-115' };
const MMR = { id: '03', name: 'MMR', catalogId: 'catalog-03' };

type CatalogState = { data?: (typeof TDAP)[]; isPending: boolean; isError: boolean };
const LOADED: CatalogState = { data: [MMR, TDAP], isPending: false, isError: false };
const catalog = vi.hoisted(() => ({ state: {} as { data?: unknown[]; isPending: boolean; isError: boolean } }));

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
  useAppointmentData: () => ({
    encounter: { id: 'enc-1', location: [{ location: { reference: 'Location/loc-1' } }] },
    resources: { encounter: { id: 'enc-1' }, patient: { id: 'pat-1' } },
  }),
}));

const { lotsQueries, lotsOnHand } = vi.hoisted(() => ({
  lotsQueries: [] as unknown[],
  lotsOnHand: { data: undefined as unknown[] | undefined },
}));
vi.mock('src/features/admin/inventory/inventory.queries', () => ({
  useInventoryLotsOnHand: (query: unknown) => {
    lotsQueries.push(query);
    return { data: lotsOnHand.data };
  },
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

vi.mock('../../src/features/visits/in-person/hooks/useImmunization', () => ({
  useCancelImmunizationOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateUpdateImmunizationOrder: () => ({ mutateAsync: createUpdateOrder, isPending: false }),
  useGetImmunizationOrders: ({ orderId }: { orderId?: string }) => ({
    data: orderId ? SAVED_ORDER : undefined,
    isLoading: false,
  }),
  useVaccineCatalog: () => catalog.state,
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
import {
  QUICK_PICKS_UNAVAILABLE_MESSAGE,
  VACCINE_CATALOG_FAILED_MESSAGE,
} from '../../src/features/immunization/components/ImmunizationMenu';
import { ImmunizationOrderCreateEdit } from '../../src/features/immunization/pages/ImmunizationOrderCreateEdit';
import { useCommandPaletteSource } from '../../src/hooks/useCommandPaletteSource';
import { usePendingQuickPick } from '../../src/hooks/usePendingQuickPick';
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
    catalog.state = LOADED;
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

  it('orders the vaccine with its dose and units alone, by its CVX code with its catalog entry', async () => {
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
        medication: TDAP,
        dose: '0.5',
        units: 'ml',
        orderedProvider: { id: 'prov-1', name: 'Dr. Test' },
      },
      administrationDetails: {},
    });
    expect(useImmunizationOrderStore.getState().hasDraft('enc-1')).toBe(false);
  });

  it("asks for the lots of the picked vaccine at the encounter's location once Administration is opened", async () => {
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);
    await pickVaccine(user, 'Tdap');
    lotsQueries.length = 0;

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle));

    expect(lotsQueries).toContainEqual({ catalogMedicationId: 'catalog-115', locationId: 'loc-1', enabled: true });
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

  it('fills the order and the CPT codes from a quick pick picked in the immunization menu, and none of its lot details', async () => {
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
    await user.click(
      within(screen.getByRole('listbox', { name: 'Quick picks' })).getByRole('option', { name: 'Adult booster' })
    );
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine)).toHaveTextContent('Tdap');
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.administrationSummary)).toHaveTextContent(/^CPT 90715$/);
    await user.click(orderButton());

    await waitFor(() => expect(createUpdateOrder).toHaveBeenCalledTimes(1));
    expect(createUpdateOrder.mock.calls[0][0]).toEqual({
      encounterId: 'enc-1',
      orderId: undefined,
      details: {
        medication: TDAP,
        dose: '0.5',
        units: 'ml',
        orderedProvider: { id: 'prov-1', name: 'Dr. Test' },
      },
      administrationDetails: {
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

  it('fills the rest of a quick pick and leaves the immunization to pick when the catalog lacks its vaccine', async () => {
    catalog.state = { ...LOADED, data: [MMR] };
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
    await user.click(screen.getByRole('option', { name: 'Adult booster' }));
    await user.click(orderButton());

    expect(screen.getByTestId(dataTestIds.orderVaccinePage.dose)).toHaveValue(0.5);
    expect(screen.getByText('Pick the immunization.')).toBeInTheDocument();
    expect(createUpdateOrder).not.toHaveBeenCalled();
  });

  it('lets nothing be changed or ordered on a read-only visit', () => {
    accessibility.isAppointmentReadOnly = true;
    render(<ImmunizationOrderCreateEdit />);

    expect(orderButton()).toBeDisabled();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
  });
});

describe('ImmunizationOrderCreateEdit — quick picks wait for the vaccine catalog', () => {
  const PENDING: CatalogState = { isPending: true, isError: false };
  const FAILED: CatalogState = { isPending: false, isError: true };

  const paletteItems = (): unknown[] => vi.mocked(useCommandPaletteSource).mock.lastCall?.[1] ?? [];
  const pendingQuickPick = (): { handler: (quickPick: unknown) => void; ready?: boolean } => {
    const [, handler, ready] = vi.mocked(usePendingQuickPick).mock.lastCall!;
    return { handler, ready };
  };
  const openMenu = async (): Promise<void> => {
    await userEvent.setup().click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    accessibility.isAppointmentReadOnly = false;
    useImmunizationOrderStore.setState({ draftsByEncounterId: {} });
  });

  it('offers quick picks in the immunization menu only once the catalog has loaded', async () => {
    catalog.state = PENDING;
    render(<ImmunizationOrderCreateEdit />);
    await openMenu();

    expect(within(screen.getByRole('listbox', { name: 'Quick picks' })).queryAllByRole('option')).toEqual([]);
    expect(screen.getByText('Loading quick picks…')).toBeInTheDocument();
  });

  it('lists quick picks in the command palette only once the catalog has loaded', () => {
    catalog.state = PENDING;
    const { rerender } = render(<ImmunizationOrderCreateEdit />);
    expect(paletteItems()).toEqual([]);

    catalog.state = LOADED;
    rerender(<ImmunizationOrderCreateEdit />);
    expect(paletteItems()).toHaveLength(1);
  });

  it('applies a pending quick pick only once the catalog has loaded, with the catalog vaccine of its CVX code', () => {
    catalog.state = PENDING;
    const { rerender } = render(<ImmunizationOrderCreateEdit />);
    expect(pendingQuickPick().ready).toBe(false);

    catalog.state = LOADED;
    rerender(<ImmunizationOrderCreateEdit />);
    const { handler, ready } = pendingQuickPick();
    expect(ready).toBe(true);
    act(() => handler(quickPicks.list[0]));

    expect(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine)).toHaveTextContent('Tdap');
    expect(useImmunizationOrderStore.getState().getDraft('enc-1').medication).toEqual(TDAP);
  });

  it('holds quick picks while the catalog request has failed, without a loading indicator', async () => {
    catalog.state = FAILED;
    render(<ImmunizationOrderCreateEdit />);
    await openMenu();

    expect(within(screen.getByRole('listbox', { name: 'Quick picks' })).queryAllByRole('option')).toEqual([]);
    expect(screen.queryByText('Loading quick picks…')).not.toBeInTheDocument();
    expect(screen.getByText(QUICK_PICKS_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText('No quick picks yet')).not.toBeInTheDocument();
    expect(screen.getByText(VACCINE_CATALOG_FAILED_MESSAGE)).toBeInTheDocument();
    expect(paletteItems()).toEqual([]);
    expect(pendingQuickPick().ready).toBe(false);
  });
});

describe('ImmunizationOrderCreateEdit — a lot picked from Inventory, in the draft', () => {
  const stockLot = (lotNumber: string, expirationDate: string): Record<string, unknown> => ({
    id: `lot-${lotNumber}`,
    catalogMedicationId: 'catalog-115',
    locationId: 'loc-1',
    lotNumber,
    expirationDate,
    ndc: '58160-0842-11',
    manufacturer: 'GlaxoSmithKline',
    mvx: 'SKB',
    fundingSource: 'private',
    onHand: 1,
    unit: 'dose',
    status: 'active',
  });
  const A1 = stockLot('A1', '2099-01-31');
  const B2 = stockLot('B2', '2099-06-30');
  type User = ReturnType<typeof userEvent.setup>;
  const draft = (): ReturnType<ReturnType<typeof useImmunizationOrderStore.getState>['getDraft']> =>
    useImmunizationOrderStore.getState().getDraft('enc-1');
  const lotBlank = (): HTMLElement => screen.getByTestId(dataTestIds.vaccineDetailsPage.lotNumber);
  const openAdministration = (user: User): Promise<void> =>
    user.click(screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle));
  const pickLot = async (user: User, lotNumber: string): Promise<void> => {
    await user.click(lotBlank());
    await user.click(screen.getByRole('option', { name: new RegExp(`^Lot ${lotNumber}`) }));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    createUpdateOrder.mockResolvedValue({ orderId: 'order-new' });
    accessibility.isAppointmentReadOnly = false;
    catalog.state = LOADED;
    useImmunizationOrderStore.setState({ draftsByEncounterId: {} });
    lotsOnHand.data = [A1, B2];
  });

  afterEach(() => {
    lotsOnHand.data = undefined;
  });

  it.each([
    [
      'while other lots are',
      [B2],
      async (user: User): Promise<HTMLElement> => {
        await user.click(lotBlank());
        return screen.getByRole('textbox', { name: "Or type a lot that isn't listed" });
      },
    ],
    ['while no lot is', [], async (): Promise<HTMLElement> => lotBlank()],
  ])(
    "a lot typed over the lot picked in a restored draft drops that lot's details once, when it is no longer on hand %s",
    async (_case, onHand, lotInput) => {
      const user = userEvent.setup();
      const { unmount } = render(<ImmunizationOrderCreateEdit />);
      await pickVaccine(user, 'Tdap');
      await openAdministration(user);
      await pickLot(user, 'A1');
      expect(draft()).toMatchObject({
        manufacturer: 'GlaxoSmithKline',
        administrationDetails: { lot: 'A1', expDate: '2099-01-31', ndc: '58160-0842-11', mvx: 'SKB' },
        lotDetailsFor: 'A1',
      });
      unmount();
      lotsOnHand.data = onHand;

      render(<ImmunizationOrderCreateEdit />);
      await openAdministration(user);
      const input = await lotInput(user);
      await user.clear(input);
      await user.type(input, 'Z9{Enter}');

      expect(draft().administrationDetails).toMatchObject({ lot: 'Z9', expDate: '', ndc: '', mvx: '' });
      expect(draft().manufacturer).toBe('');
      expect(draft().lotDetailsFor).toBeUndefined();

      await user.type(screen.getByTestId(dataTestIds.vaccineDetailsPage.ndcCode), '12345-6789-01');
      await user.type(await lotInput(user), '8');

      expect(draft().administrationDetails).toMatchObject({ lot: 'Z98', ndc: '12345-6789-01' });
    }
  );

  it('records the lot picked last, and no lot once a quick pick changes the vaccine', async () => {
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);
    await pickVaccine(user, 'MMR');
    await openAdministration(user);

    await pickLot(user, 'A1');
    expect(draft().lotDetailsFor).toBe('A1');
    await pickLot(user, 'B2');
    expect(draft().lotDetailsFor).toBe('B2');

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
    await user.click(
      within(screen.getByRole('listbox', { name: 'Quick picks' })).getByRole('option', { name: 'Adult booster' })
    );

    expect(draft()).toMatchObject({ medication: TDAP, administrationDetails: { lot: '' } });
    expect(draft().lotDetailsFor).toBeUndefined();
  });

  it('restores the lot a draft was filled from without sending it with the order', async () => {
    useImmunizationOrderStore.getState().setDraft('enc-1', {
      medication: TDAP,
      dose: '0.5',
      units: 'ml',
      administrationDetails: { lot: 'A1', expDate: '2099-01-31', ndc: '58160-0842-11', mvx: 'SKB' },
      lotDetailsFor: 'A1',
    });
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await user.click(orderButton());

    await waitFor(() => expect(createUpdateOrder).toHaveBeenCalledTimes(1));
    expect(createUpdateOrder.mock.calls[0][0].details).toEqual({
      medication: TDAP,
      dose: '0.5',
      units: 'ml',
      orderedProvider: { id: 'prov-1', name: 'Dr. Test' },
    });
    expect(JSON.stringify(createUpdateOrder.mock.calls[0][0])).not.toContain('lotDetailsFor');
  });
});
