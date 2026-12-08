import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Suggested administration CPT codes on a new immunization order (OTR-3949).

// ─── Mocks (must come before component imports) ─────────────────────────────

const { createUpdateOrder, navigate, accessibility, quickPicks, visit } = vi.hoisted(() => ({
  createUpdateOrder: vi.fn(),
  navigate: vi.fn(),
  accessibility: { isAppointmentReadOnly: false },
  // the patient's birth date, and the orders already on the visit
  visit: { birthDate: undefined as string | undefined, orders: [] as unknown[] },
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
    resources: { encounter: { id: 'enc-1' }, patient: { id: 'pat-1', birthDate: visit.birthDate } },
  }),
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
  useGetImmunizationOrders: ({ orderId, encounterIds }: { orderId?: string; encounterIds?: string[] }) => ({
    data: orderId ? SAVED_ORDER : encounterIds ? { orders: visit.orders } : undefined,
    isLoading: false,
  }),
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
import { ImmunizationOrderCreateEdit } from '../../src/features/immunization/pages/ImmunizationOrderCreateEdit';
import { useImmunizationOrderStore } from '../../src/state/draft-data.store';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const orderButton = (): HTMLElement => screen.getByTestId(dataTestIds.orderVaccinePage.orderVaccineButton);

const pickVaccine = async (user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> => {
  await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
  await user.type(screen.getByRole('combobox', { name: 'Immunization' }), name);
  await user.click(within(screen.getByRole('listbox', { name: 'Vaccines' })).getByRole('option', { name }));
};

const fillDose = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await user.type(screen.getByTestId(dataTestIds.orderVaccinePage.dose), '0.5');
  await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.units));
  await user.click(screen.getByRole('option', { name: 'mL' }));
};

const summary = (): HTMLElement => screen.getByTestId(dataTestIds.orderVaccinePage.administrationSummary);

const sentCodes = (): string[] =>
  (createUpdateOrder.mock.calls[0][0].administrationDetails.cptCodes ?? []).map(
    (cpt: { code: string; billableUnits?: number }) =>
      cpt.billableUnits ? `${cpt.code}×${cpt.billableUnits}` : cpt.code
  );

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('ImmunizationOrderCreateEdit — suggested CPT codes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createUpdateOrder.mockResolvedValue({ orderId: 'order-new' });
    accessibility.isAppointmentReadOnly = false;
    visit.birthDate = undefined;
    visit.orders = [];
    useImmunizationOrderStore.setState({ draftsByEncounterId: {} });
  });

  it('a child gets 90460 and 90461 for each extra component of the vaccine, marked suggested, and they are sent', async () => {
    visit.birthDate = '2026-09-01';
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await pickVaccine(user, 'DTaP-Hep B-IPV');
    expect(summary()).toHaveTextContent('CPT 90460, 90461 ×4 (suggested)');
    await fillDose(user);
    await user.click(orderButton());

    await waitFor(() => expect(createUpdateOrder).toHaveBeenCalledTimes(1));
    expect(sentCodes()).toEqual(['90460', '90461×4']);
  });

  it('an adult gets 90471 for the visit’s first vaccine', async () => {
    visit.birthDate = '1980-05-05';
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await pickVaccine(user, 'Tdap');
    expect(summary()).toHaveTextContent('CPT 90471 (suggested)');
  });

  it('a vaccine ordered after another order of the visit took 90471 gets 90472; a cancelled order does not count', async () => {
    visit.birthDate = '1980-05-05';
    visit.orders = [
      { id: 'o-1', status: 'administered', administrationDetails: { cptCodes: [{ code: '90471', display: '' }] } },
    ];
    const user = userEvent.setup();
    const { unmount } = render(<ImmunizationOrderCreateEdit />);
    await pickVaccine(user, 'Tdap');
    expect(summary()).toHaveTextContent('CPT 90472 (suggested)');
    unmount();

    visit.orders = [
      { id: 'o-1', status: 'cancelled', administrationDetails: { cptCodes: [{ code: '90471', display: '' }] } },
    ];
    useImmunizationOrderStore.setState({ draftsByEncounterId: {} });
    render(<ImmunizationOrderCreateEdit />);
    await pickVaccine(user, 'Tdap');
    expect(summary()).toHaveTextContent('CPT 90471 (suggested)');
  });

  it('follows a change of route: nasal takes 90473', async () => {
    visit.birthDate = '1980-05-05';
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await pickVaccine(user, 'Influenza, live, trivalent, intranasal, PF');
    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.route));
    await user.click(screen.getByRole('option', { name: 'Nasal route' }));
    expect(summary()).toHaveTextContent('CPT 90473 (suggested)');
  });

  it('a quick pick’s codes are kept as they are, not suggested over', async () => {
    visit.birthDate = '2026-09-01';
    const user = userEvent.setup();
    render(<ImmunizationOrderCreateEdit />);

    await user.click(screen.getByTestId(dataTestIds.orderVaccinePage.vaccine));
    await user.click(
      within(screen.getByRole('listbox', { name: 'Quick picks' })).getByRole('option', { name: 'Adult booster' })
    );
    expect(summary()).toHaveTextContent('CPT 90715');
    expect(summary()).not.toHaveTextContent('suggested');
  });

  it('a saved order is never given suggested codes', () => {
    visit.birthDate = '2026-09-01';
    render(<ImmunizationOrderCreateEdit orderId="order-1" />);

    expect(screen.queryByText(/suggested/)).not.toBeInTheDocument();
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.administrationSummary)).not.toHaveTextContent('CPT');
  });

  it('a read-only visit is not given suggested codes', async () => {
    accessibility.isAppointmentReadOnly = true;
    render(<ImmunizationOrderCreateEdit />);
    expect(screen.queryByText(/suggested/)).not.toBeInTheDocument();
  });
});
