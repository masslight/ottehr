import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DateTime } from 'luxon';
import { InventoryLot } from 'utils/lib/types/api/config/in-house-medications';
import { IN_HOUSE_CONTAINED_MEDICATION_ID } from 'utils/lib/types/api/medication-administration.constants';
import {
  ExtendedMedicationDataForResponse,
  inHouseMedicationsMedicationApplianceRoutes,
} from 'utils/lib/types/api/medication-administration.types';
import { NDC_FORMAT_ERROR_MESSAGE } from 'utils/lib/types/data/billing/billing.constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dataTestIds } from '../../src/constants/data-test-ids';
import { EditableMedicationCard } from '../../src/features/visits/in-person/components/medication-administration/medication-editable-card/EditableMedicationCard';

const { inventory, updateMedication, enqueueSnackbar } = vi.hoisted(() => ({
  inventory: { lots: [] as unknown[] },
  updateMedication: vi.fn(),
  enqueueSnackbar: vi.fn(),
}));

vi.mock('notistack', async () => ({ ...(await vi.importActual('notistack')), enqueueSnackbar }));

vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual('react-router-dom')),
  useNavigate: () => vi.fn(),
  useParams: () => ({ id: 'appointment-1' }),
}));
vi.mock('src/api/api', () => ({
  getInHouseMedicationQuickPicks: vi.fn(),
  createInHouseMedicationQuickPick: vi.fn(),
  updateInHouseMedicationQuickPick: vi.fn(),
}));
vi.mock(
  '../../src/features/visits/in-person/components/medication-administration/statuses/MedicationStatusChip',
  () => ({ MedicationStatusChip: () => <div /> })
);
vi.mock('src/components/input/CptCodesInput', () => ({
  CptCodesInput: () => <div />,
  CptCodeSearch: () => <div />,
  addCptCode: (codes: unknown[]) => codes,
  removeCptCode: (codes: unknown[]) => codes,
  designateMedicationCptCode: (codes: unknown[]) => codes,
}));
vi.mock('../../src/features/admin/inventory/inventory.queries', () => ({
  useInventoryLotsOnHand: () => ({ data: inventory.lots }),
}));
vi.mock('../../src/features/visits/in-person/hooks/useMedicationHistory', () => ({
  useMedicationHistory: () => ({ isLoading: false, medicationHistory: [], refetchHistory: vi.fn() }),
}));
vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({ mappedData: {}, resources: { encounter: { id: 'enc-ndc-test' } } }),
}));
vi.mock('../../src/features/visits/shared/hooks/useAssignedProvider', () => ({
  useAssignedProvider: () => ({ isAssignedProviderStale: false }),
}));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehr: {}, oystehrZambda: {} }) }));
vi.mock('../../src/hooks/useEvolveUser', () => ({ default: () => ({ hasRole: () => false }) }));
vi.mock('../../src/hooks/useMergedQuickPicks', () => ({
  sortQuickPicks: () => 0,
  useMergedInHouseMedicationQuickPicks: () => ({ quickPicks: [], loading: false, refetch: vi.fn() }),
}));
vi.mock('../../src/hooks/usePendingQuickPick', () => ({ usePendingQuickPick: vi.fn() }));
vi.mock('../../src/features/visits/in-person/hooks/useGetFieldOptions', () => ({
  useFieldsSelectsOptions: () =>
    new Proxy({} as Record<string, unknown>, { get: () => ({ options: [], status: 'loaded' }) }),
}));
vi.mock('../../src/features/visits/in-person/hooks/useMedicationManagement', () => ({
  useMedicationManagement: () => ({
    updateMedication,
    getMedicationFieldValue: (medication: Record<string, unknown>, field: string) => medication[field] ?? '',
    getIsMedicationEditable: () => true,
    deleteMedication: vi.fn(),
  }),
}));

const INVALID_NDCS = ['4', '0409-4888-02', '00409488802'];

const order = (
  status: ExtendedMedicationDataForResponse['status'],
  ndc: string | undefined
): ExtendedMedicationDataForResponse => ({
  id: 'ma-1',
  status,
  patient: 'p-1',
  encounterId: 'enc-ndc-test',
  medicationId: IN_HOUSE_CONTAINED_MEDICATION_ID,
  medicationName: 'Medication One',
  dose: 2,
  units: 'mg',
  route: inHouseMedicationsMedicationApplianceRoutes.ORAL.code,
  providerId: 'prov-1',
  lotNumber: 'A123',
  expDate: DateTime.now().plus({ years: 1 }).toISODate()!,
  ndc,
  effectiveDateTime: DateTime.now().toISO()!,
  interactions: { drugInteractions: [], allergyInteractions: [] },
  providerCreatedTheOrder: 'Dr One',
  providerCreatedTheOrderId: 'prov-1',
  dateTimeCreated: DateTime.now().toISO()!,
});

const LAYOUTS = [
  { type: 'order-edit', status: 'pending' },
  { type: 'completed-edit', status: 'administered' },
] as const;

const ndcInput = (): HTMLElement => {
  const field = screen.getByTestId(dataTestIds.orderMedicationPage.inputField('ndc'));
  return field instanceof HTMLInputElement ? field : within(field).getByRole('textbox');
};

const enterNdc = async (user: ReturnType<typeof userEvent.setup>, ndc: string): Promise<void> => {
  await user.clear(ndcInput());
  if (ndc) await user.type(ndcInput(), ndc);
};

const save = (user: ReturnType<typeof userEvent.setup>, type: (typeof LAYOUTS)[number]['type']): Promise<void> =>
  user.click(
    type === 'order-edit'
      ? screen.getByTestId(dataTestIds.orderMedicationPage.fillOrderToSaveButton)
      : screen.getByTestId(dataTestIds.inHouseMedicationsPage.administeredButton)
  );

const confirm = async (
  user: ReturnType<typeof userEvent.setup>,
  type: (typeof LAYOUTS)[number]['type']
): Promise<void> => {
  if (type === 'completed-edit') await user.click(await screen.findByTestId(dataTestIds.dialog.proceedButton));
};

describe.each(LAYOUTS)('EditableMedicationCard - NDC format in $type', ({ type, status }) => {
  beforeEach(() => {
    inventory.lots = [];
    updateMedication.mockReset().mockResolvedValue({});
    enqueueSnackbar.mockReset();
  });

  it.each(INVALID_NDCS)('blocks saving an NDC changed to %s until it is fixed', async (ndc) => {
    const user = userEvent.setup();
    render(<EditableMedicationCard type={type} medication={order(status, '00409-4888-02')} />);

    await enterNdc(user, ndc);
    expect(screen.queryByText(NDC_FORMAT_ERROR_MESSAGE)).not.toBeInTheDocument();

    await save(user, type);
    expect(screen.getByText(NDC_FORMAT_ERROR_MESSAGE)).toBeInTheDocument();
    expect(enqueueSnackbar).toHaveBeenCalledWith(NDC_FORMAT_ERROR_MESSAGE, { variant: 'error' });
    expect(ndcInput()).toHaveAttribute('aria-invalid', 'true');
    expect(ndcInput()).toHaveAccessibleDescription(NDC_FORMAT_ERROR_MESSAGE);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(updateMedication).not.toHaveBeenCalled();

    await enterNdc(user, '12345-6789-01');
    expect(screen.queryByText(NDC_FORMAT_ERROR_MESSAGE)).not.toBeInTheDocument();
    await save(user, type);
    await confirm(user, type);
    await waitFor(() => expect(updateMedication).toHaveBeenCalledTimes(1));
    expect(updateMedication.mock.calls[0][0].orderData).toMatchObject({ ndc: '12345-6789-01' });
  });

  it.each(INVALID_NDCS)('saves other changes to an order whose saved NDC %s was not touched', async (ndc) => {
    const user = userEvent.setup();
    render(<EditableMedicationCard type={type} medication={order(status, ndc)} />);

    await user.type(
      type === 'order-edit'
        ? screen.getByRole('textbox', { name: 'manufacturer' })
        : screen.getByRole('textbox', { name: 'Manufacturer' }),
      'Pfizer'
    );
    await save(user, type);
    await confirm(user, type);

    await waitFor(() => expect(updateMedication).toHaveBeenCalledTimes(1));
    expect(updateMedication.mock.calls[0][0].orderData).toMatchObject({ ndc, manufacturer: 'Pfizer' });
  });

  it('allows clearing the NDC', async () => {
    const user = userEvent.setup();
    render(<EditableMedicationCard type={type} medication={order(status, '12345-6789-01')} />);

    await enterNdc(user, '');
    await save(user, type);
    await confirm(user, type);

    await waitFor(() => expect(updateMedication).toHaveBeenCalledTimes(1));
  });
});

describe('EditableMedicationCard - NDC filled from the inventory lot', () => {
  const SAVED_NDC = '00409-1234-01';

  const renderDispense = async (
    lotNdc: string,
    savedNdc?: string,
    filledNdc = lotNdc
  ): Promise<ReturnType<typeof userEvent.setup>> => {
    const lot: InventoryLot = {
      id: 'lot-b',
      catalogMedicationId: 'med-1',
      locationId: 'loc-a',
      lotNumber: 'B456',
      expirationDate: DateTime.now().plus({ years: 1 }).toISODate()!,
      ndc: lotNdc,
      onHand: 10,
      unit: 'vial',
      status: 'active',
    };
    inventory.lots = [lot];
    render(
      <EditableMedicationCard
        type="dispense"
        medication={{ ...order('pending', savedNdc), lotNumber: undefined, expDate: undefined }}
      />
    );
    await waitFor(() => expect(ndcInput()).toHaveValue(filledNdc));
    return userEvent.setup();
  };

  beforeEach(() => {
    updateMedication.mockReset().mockResolvedValue({});
    enqueueSnackbar.mockReset();
  });

  it.each([
    { lotNdc: '4', savedNdc: SAVED_NDC },
    { lotNdc: '0409488802', savedNdc: SAVED_NDC },
    { lotNdc: '00409-4888-02', savedNdc: SAVED_NDC },
    { lotNdc: '4', savedNdc: undefined },
  ])(
    'records Not Administered without the lot NDC $lotNdc when the order has $savedNdc',
    async ({ lotNdc, savedNdc }) => {
      const user = await renderDispense(lotNdc, savedNdc);

      await user.click(screen.getByTestId(dataTestIds.inHouseMedicationsPage.notAdministeredButton));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('combobox'));
      await user.click(await screen.findByRole('option', { name: 'Patient refused' }));
      await user.click(within(dialog).getByTestId(dataTestIds.dialog.proceedButton));

      await waitFor(() => expect(updateMedication).toHaveBeenCalledTimes(1));
      const request = updateMedication.mock.calls[0][0];
      expect(request.newStatus).toBe('administered-not');
      expect(request.orderData.ndc).toBe(savedNdc);
      expect(enqueueSnackbar).not.toHaveBeenCalled();
    }
  );

  it.each(['0409-4888-02', '00409488802'])('administers from a lot whose NDC is recorded as %s', async (lotNdc) => {
    const user = await renderDispense(lotNdc, SAVED_NDC, '00409-4888-02');

    await user.click(screen.getByTestId(dataTestIds.inHouseMedicationsPage.administeredButton));
    await user.click(await screen.findByTestId(dataTestIds.dialog.proceedButton));

    await waitFor(() => expect(updateMedication).toHaveBeenCalledTimes(1));
    expect(updateMedication.mock.calls[0][0]).toMatchObject({
      newStatus: 'administered',
      orderData: { ndc: '00409-4888-02', lotNumber: 'B456' },
    });
  });

  it('still blocks Not Administered when the clinician entered the invalid NDC', async () => {
    const user = await renderDispense('4', SAVED_NDC);

    await enterNdc(user, '4');
    await user.click(screen.getByTestId(dataTestIds.inHouseMedicationsPage.notAdministeredButton));

    expect(screen.getByText(NDC_FORMAT_ERROR_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(updateMedication).not.toHaveBeenCalled();
  });

  it.each(['administeredButton', 'partlyAdministeredButton'] as const)(
    'blocks the %s while the NDC taken from the lot cannot be converted',
    async (button) => {
      const user = await renderDispense('4', SAVED_NDC);

      await user.click(screen.getByTestId(dataTestIds.inHouseMedicationsPage[button]));

      expect(screen.getByText(NDC_FORMAT_ERROR_MESSAGE)).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(updateMedication).not.toHaveBeenCalled();
    }
  );
});
