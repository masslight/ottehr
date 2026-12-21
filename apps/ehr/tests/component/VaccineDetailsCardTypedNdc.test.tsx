import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { administerOrder, orders } = vi.hoisted(() => ({
  administerOrder: vi.fn(),
  orders: { current: [] as unknown[] },
}));

const quickPickState = {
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
};

vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual<object>('react-router-dom')),
  useNavigate: () => vi.fn(),
  useParams: () => ({ id: 'appointment-1' }),
}));
vi.mock('src/features/visits/in-person/hooks/useImmunization', () => ({
  useGetImmunizationOrders: () => ({ data: { orders: orders.current } }),
  useAdministerImmunizationOrder: () => ({ mutateAsync: administerOrder }),
  useCancelImmunizationOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useVaccineCatalog: () => ({ data: [TDAP, { id: '03', name: 'MMR' }], isPending: false, isError: false }),
}));
vi.mock('src/features/admin/inventory/inventory.queries', () => ({
  useInventoryLotsOnHand: () => ({ data: undefined }),
}));
vi.mock('src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({
    encounter: { id: 'enc-1' },
    mappedData: {},
    resources: { patient: { resourceType: 'Patient', id: 'patient-1' } },
  }),
}));
vi.mock('src/features/immunization/components/OrderHistoryTable', () => ({ OrderHistoryTable: () => <div /> }));
vi.mock('src/features/immunization/components/ImmunizationNotes', () => ({ ImmunizationNotes: () => <div /> }));
vi.mock('src/components/AccordionCard', () => ({
  AccordionCard: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('src/features/visits/shared/components/QuickPickSaveDialogs', () => ({ QuickPickSaveDialogs: () => <div /> }));
vi.mock('src/features/immunization/hooks/useImmunizationQuickPickManagement', () => ({
  useImmunizationQuickPickManagement: () => quickPickState,
}));
vi.mock('src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => ({ isAppointmentReadOnly: false }),
}));
vi.mock('src/features/visits/shared/hooks/useOystehrAPIClient', () => ({ useOystehrAPIClient: () => ({}) }));
vi.mock('src/hooks/useGetPatient', () => ({ useGetPatientAccount: () => ({ data: undefined, isError: false }) }));
vi.mock('src/hooks/useEvolveUser', () => ({ default: () => ({ hasRole: () => false }) }));
vi.mock('src/components/dialogs/AppDialog', () => ({ AppDialog: () => <div /> }));
vi.mock('src/features/visits/in-person/components/RoundedButton', () => ({
  ButtonRounded: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  ),
}));
vi.mock('src/features/immunization/components/OrderStatusChip', () => ({ OrderStatusChip: () => <div /> }));
vi.mock('src/features/immunization/components/AdministrationConfirmationDialog', () => ({
  AdministrationConfirmationDialog: ({ open, handleConfirm }: { open: boolean; handleConfirm: () => void }) =>
    open ? (
      <button type="button" onClick={handleConfirm}>
        Confirm
      </button>
    ) : null,
}));
vi.mock('src/features/immunization/hooks/useImmunizationDiagnosisOptions', () => ({
  useImmunizationDiagnosisOptions: () => [],
}));
vi.mock('src/components/input/EmployeeSelectInput', () => ({
  useEmployeeOptions: () => ({ options: [], isLoading: false }),
}));
vi.mock('src/components/input/CptCodesInput', () => ({ CptCodesInput: () => <div /> }));

import { dataTestIds } from '../../src/constants/data-test-ids';
import { VaccineDetailsCardList } from '../../src/features/immunization/components/VaccineDetailsCardList';
import { TYPED_NDC_LOOKUP_DELAY_MS } from '../../src/features/immunization/hooks/useTypedNdcLookup';

type User = ReturnType<typeof userEvent.setup>;

const TDAP = { id: '115', name: 'Tdap' };
const MMR_NDC = '00006-4681-00';
const BOOSTRIX_NDC = '58160-0842-11';
const MMR_WARNING = 'NDC 00006-4681-00 is MMR, not Tdap. Check the box.';

const tdapOrder = (
  id: string,
  orderedDateTime: string,
  manufacturer?: { name: string; mvx: string }
): Record<string, unknown> => ({
  id,
  status: 'pending',
  encounterId: 'enc-1',
  details: {
    medication: TDAP,
    dose: '0.5',
    units: 'ml',
    orderedProvider: { id: 'prov-1', name: 'Dr. Test' },
    orderedDateTime,
    manufacturer: manufacturer?.name,
  },
  administrationDetails: {
    lot: 'L1',
    expDate: '2027-01-31',
    mvx: manufacturer?.mvx ?? '',
    cvx: '115',
    ndc: MMR_NDC,
    visGiven: true,
    visGivenDate: '2026-11-10',
    administeredProvider: { id: '', name: '' },
  },
});
const ORDER_A = tdapOrder('order-a', '2026-11-09T11:00:00Z');
const ORDER_B = tdapOrder('order-b', '2026-11-09T10:00:00Z');
const ORDER_A_SAVED_ELSEWHERE = tdapOrder('order-a', '2026-11-09T11:00:00Z', { name: 'Sanofi Pasteur', mvx: 'PMC' });

const card = (orderId: string): HTMLElement => document.getElementById(`order-${orderId}`)!;
const ndcBlank = (orderId: string): HTMLInputElement =>
  within(card(orderId)).getByTestId(dataTestIds.vaccineDetailsPage.ndcCode);
const warning = (orderId: string): HTMLElement | null =>
  within(card(orderId)).queryByTestId(dataTestIds.vaccineDetailsPage.ndcMismatch);
const manufacturer = (orderId: string): HTMLElement =>
  within(card(orderId)).getByTestId(dataTestIds.orderVaccinePage.manufacturer);
const waitMs = (ms: number): Promise<void> => act(() => vi.advanceTimersByTimeAsync(ms));

const retypeNdc = (user: User, orderId: string, ndc: string): Promise<void> =>
  user.type(ndcBlank(orderId), ndc, {
    initialSelectionStart: 0,
    initialSelectionEnd: ndcBlank(orderId).value.length,
  });

const pickVaccine = async (user: User, orderId: string, name: string): Promise<void> => {
  await user.click(within(card(orderId)).getByTestId(dataTestIds.orderVaccinePage.vaccine));
  await user.type(screen.getByRole('combobox', { name: 'Immunization' }), name);
  await user.click(within(screen.getByRole('listbox', { name: 'Vaccines' })).getByRole('option', { name }));
};

const renderList = (): { loadAgain: (next: unknown[]) => void } => {
  const view = render(
    <MemoryRouter>
      <VaccineDetailsCardList />
    </MemoryRouter>
  );
  return {
    loadAgain: (next) => {
      orders.current = next;
      view.rerender(
        <MemoryRouter>
          <VaccineDetailsCardList />
        </MemoryRouter>
      );
    },
  };
};

describe('VaccineDetailsCard - an NDC typed on one order of the list', () => {
  let user: User;

  beforeEach(() => {
    orders.current = [ORDER_A, ORDER_B];
    administerOrder.mockReset().mockResolvedValue({});
    vi.useFakeTimers({ shouldAdvanceTime: true });
    user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('warns on that order alone, though another order has the same vaccine and NDC', async () => {
    renderList();

    await retypeNdc(user, 'order-a', MMR_NDC);
    await waitMs(TYPED_NDC_LOOKUP_DELAY_MS);

    expect(warning('order-a')).toHaveTextContent(MMR_WARNING);
    expect(warning('order-b')).not.toBeInTheDocument();
  });

  it('is dropped while typing pauses when the order is loaded again', async () => {
    const { loadAgain } = renderList();
    await retypeNdc(user, 'order-a', MMR_NDC);

    loadAgain([ORDER_A_SAVED_ELSEWHERE, ORDER_B]);
    await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);

    expect(warning('order-a')).not.toBeInTheDocument();
    expect(ndcBlank('order-a')).toHaveValue(MMR_NDC);
    expect(manufacturer('order-a')).toHaveTextContent('Sanofi Pasteur');
  });

  it('drops the warning about the package identified when the order is loaded again', async () => {
    const { loadAgain } = renderList();
    await retypeNdc(user, 'order-a', MMR_NDC);
    await waitMs(TYPED_NDC_LOOKUP_DELAY_MS);
    expect(warning('order-a')).toHaveTextContent(MMR_WARNING);

    loadAgain([ORDER_A_SAVED_ELSEWHERE, ORDER_B]);

    expect(warning('order-a')).not.toBeInTheDocument();
    await pickVaccine(user, 'order-a', 'MMR');
    await pickVaccine(user, 'order-a', 'Tdap');
    expect(warning('order-a')).not.toBeInTheDocument();
  });

  it('leaves the manufacturer of the order loaded again alone after the lookup filled one', async () => {
    const { loadAgain } = renderList();
    await retypeNdc(user, 'order-a', BOOSTRIX_NDC);
    await waitMs(TYPED_NDC_LOOKUP_DELAY_MS);
    expect(manufacturer('order-a')).toHaveTextContent('GlaxoSmithKline');

    loadAgain([ORDER_A_SAVED_ELSEWHERE, ORDER_B]);
    await user.clear(ndcBlank('order-a'));
    expect(manufacturer('order-a')).toHaveTextContent('Sanofi Pasteur');
    await user.type(ndcBlank('order-a'), '5816084211');
    await waitMs(5 * TYPED_NDC_LOOKUP_DELAY_MS);

    expect(manufacturer('order-a')).toHaveTextContent('Sanofi Pasteur');
  });

  it('administers with nothing of its own', async () => {
    renderList();
    await retypeNdc(user, 'order-a', BOOSTRIX_NDC);
    await waitMs(TYPED_NDC_LOOKUP_DELAY_MS);

    await user.click(within(card('order-a')).getByRole('button', { name: 'Administered' }));
    await user.click(await screen.findByRole('button', { name: 'Confirm' }));

    await vi.waitFor(() => expect(administerOrder).toHaveBeenCalledTimes(1));
    const request = administerOrder.mock.calls[0][0];
    expect(request.details).toMatchObject({ manufacturer: 'GlaxoSmithKline' });
    expect(request.administrationDetails).toMatchObject({ ndc: BOOSTRIX_NDC, mvx: 'SKB' });
    for (const sent of [request, request.details, request.administrationDetails]) {
      expect(sent).not.toHaveProperty('typedNdc');
      expect(sent).not.toHaveProperty('manufacturerSource');
    }
  });
});
