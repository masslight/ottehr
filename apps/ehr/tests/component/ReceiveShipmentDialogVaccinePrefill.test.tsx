import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Medication } from 'fhir/r4b';
import { getMedicationInventory, lookupNdc, receiveMedicationShipment } from 'src/api/api';
import { dataTestIds } from 'src/constants/data-test-ids';
import {
  GetMedicationInventoryResponse,
  VACCINE_DEFAULT_INVENTORY,
} from 'utils/lib/types/api/config/in-house-medications';
import {
  CVX_CODE_SYSTEM_URL,
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReceiveShipmentDialog from '../../src/features/admin/inventory/ReceiveShipmentDialog';

vi.mock('src/api/api', () => ({
  getMedicationInventory: vi.fn(),
  lookupNdc: vi.fn(),
  receiveMedicationShipment: vi.fn(),
}));
vi.mock('src/hooks/useAppClients', () => {
  const clients = { oystehrZambda: {} };
  return { useApiClients: () => clients };
});
vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));

type LastReceivedLot = NonNullable<GetMedicationInventoryResponse['lastReceivedLot']>;

const vaccine: Medication & { id: string } = {
  resourceType: 'Medication',
  id: 'vaccine-1',
  identifier: [
    { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_VACCINE_TYPE_CODE },
    { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: 'MMR' },
  ],
  code: { coding: [{ system: CVX_CODE_SYSTEM_URL, code: '03' }] },
};
const MERCK_LOT: LastReceivedLot = {
  id: 'lot-1',
  locationId: 'loc-a',
  lotNumber: 'Y0112',
  ndc: '00006-4681-00',
  manufacturer: 'Merck and Co., Inc.',
  mvx: 'MSD',
  vendor: 'McKesson',
};

const renderDialog = (lastReceivedLot: LastReceivedLot | undefined): void => {
  vi.mocked(getMedicationInventory)
    .mockReset()
    .mockResolvedValue(lastReceivedLot ? { lastReceivedLot } : {});
  const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ReceiveShipmentDialog
        open
        onClose={vi.fn()}
        medication={vaccine}
        inventory={VACCINE_DEFAULT_INVENTORY}
        locations={[{ id: 'loc-a', name: 'Main Street' }]}
      />
    </QueryClientProvider>
  );
};

const manufacturer = (): HTMLElement => screen.getByRole('combobox', { name: /Manufacturer/ });
const ndcField = (): HTMLInputElement => screen.getByTestId(dataTestIds.receiveShipmentDialog.ndcField);
const vendorField = (): HTMLInputElement => screen.getByLabelText('Vendor (optional)');
const waitMs = (ms: number): Promise<void> => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

describe('Receive Shipment dialog for a vaccine, filled from the last lot received', () => {
  beforeEach(() => {
    // the NDC filled from the last lot is looked up like a typed one; here the crosswalk does not know it
    vi.mocked(lookupNdc).mockReset().mockResolvedValue({ status: 'not-found' });
    vi.mocked(receiveMedicationShipment)
      .mockReset()
      .mockResolvedValue({} as never);
  });

  it('picks the manufacturer of the last lot received from the manufacturers list, and receives under its MVX code', async () => {
    const user = userEvent.setup();
    renderDialog(MERCK_LOT);

    await waitFor(() => expect(manufacturer()).toHaveTextContent('Merck and Co., Inc.'));
    expect(ndcField().value).toBe(MERCK_LOT.ndc);
    expect(vendorField().value).toBe(MERCK_LOT.vendor);
    expect(screen.getByText('NDC, manufacturer and vendor are filled from the last lot received.')).toBeInTheDocument();

    await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.lotNumberField), 'Y0113');
    await user.click(screen.getByLabelText(/Expiration Date/));
    await user.keyboard('01012028');
    await user.type(screen.getByTestId(dataTestIds.receiveShipmentDialog.quantityField), '10');
    await user.click(screen.getByRole('combobox', { name: /Funding source/ }));
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'Private' }));
    await screen.findByText(/is not in the CDC NDC crosswalk/);
    await user.click(screen.getByRole('button', { name: 'Receive 10 Doses' }));

    await waitFor(() => expect(receiveMedicationShipment).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(receiveMedicationShipment).mock.calls[0][1];
    expect(sent).toMatchObject({ mvx: 'MSD', ndc: MERCK_LOT.ndc, vendor: MERCK_LOT.vendor });
    expect(sent).not.toHaveProperty('manufacturer');
  });

  it('picks no manufacturer when the vaccine has no lot received yet', async () => {
    renderDialog(undefined);

    await waitFor(() => expect(getMedicationInventory).toHaveBeenCalledTimes(1));
    await waitMs(50);

    expect(manufacturer()).toHaveTextContent(/^\W*$/);
    expect(ndcField().value).toBe('');
    expect(screen.queryByText(/filled from the last lot received/)).not.toBeInTheDocument();
  });

  it('picks no manufacturer from a last lot without an MVX code, and does not match its typed name to the list', async () => {
    renderDialog({ ...MERCK_LOT, mvx: undefined });

    await waitFor(() => expect(ndcField().value).toBe(MERCK_LOT.ndc));

    expect(vendorField().value).toBe(MERCK_LOT.vendor);
    expect(manufacturer()).toHaveTextContent(/^\W*$/);
  });
});
