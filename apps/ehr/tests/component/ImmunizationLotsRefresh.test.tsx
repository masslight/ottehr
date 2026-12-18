import { createTheme, ThemeProvider } from '@mui/material/styles';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { InventoryLot } from 'utils/lib/types/api/config/in-house-medications';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { execute, clients, visit } = vi.hoisted(() => {
  const execute = vi.fn();
  return {
    execute,
    clients: { oystehr: {}, oystehrZambda: { zambda: { execute } } },
    visit: {
      encounter: { id: 'enc-1', location: [{ location: { reference: 'Location/loc-1' } }] },
      mappedData: {},
      isLoading: false,
      resources: { encounter: { id: 'enc-1' }, patient: { id: 'pat-1' } },
    },
  };
});

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));
vi.mock('src/hooks/useAppClients', () => ({ useApiClients: () => clients }));
vi.mock('src/hooks/useEvolveUser', () => ({
  default: () => ({ hasRole: () => false, profile: 'Practitioner/prov-1', userName: 'Dr. Test' }),
}));
vi.mock('src/hooks/useGetPatient', () => ({ useGetPatientAccount: () => ({ data: {}, isError: false }) }));
vi.mock('src/hooks/useMergedQuickPicks', () => ({
  useMergedImmunizationQuickPicks: () => ({ quickPicks: [], loading: false }),
}));
vi.mock('src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => visit,
}));
vi.mock('src/features/visits/shared/hooks/useOystehrAPIClient', () => ({ useOystehrAPIClient: () => ({}) }));
vi.mock('src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => ({ isAppointmentReadOnly: false }),
}));
vi.mock('src/features/visits/shared/components/PageTitle', () => ({ PageTitle: () => <div /> }));
vi.mock('src/features/immunization/components/ImmunizationNotes', () => ({ ImmunizationNotes: () => <div /> }));
vi.mock('src/features/immunization/hooks/useImmunizationDiagnosisOptions', () => ({
  useImmunizationDiagnosisOptions: () => [],
}));
vi.mock('src/components/input/EmployeeSelectInput', () => ({
  useEmployeeOptions: () => ({ options: [], isLoading: false }),
}));
vi.mock('src/components/input/CptCodesInput', () => ({ CptCodesInput: () => <div /> }));

import { dataTestIds } from '../../src/constants/data-test-ids';
import { Immunization } from '../../src/features/immunization/pages/Immunization';

const LOT: InventoryLot = {
  id: 'lot-1',
  catalogMedicationId: 'catalog-115',
  locationId: 'loc-1',
  lotNumber: 'AB1234',
  expirationDate: '2099-01-31',
  fundingSource: 'private',
  onHand: 1,
  unit: 'dose',
  status: 'active',
};
const tdapOrder = (id: string, status: string, administrationDetails: object): Record<string, any> => ({
  id,
  status,
  encounterId: 'enc-1',
  details: {
    medication: { id: '115', name: 'Tdap', catalogId: 'catalog-115' },
    dose: '0.5',
    units: 'ml',
    orderedProvider: { id: 'prov-1', name: 'Dr. Test' },
    orderedDateTime: '2026-12-16T10:00:00Z',
  },
  administrationDetails: { cptCodes: [], ...administrationDetails },
});
const FROM_THE_LOT = {
  lot: 'AB1234',
  expDate: '2099-01-31',
  ndc: '58160-0842-11',
  mvx: 'SKB',
  visGivenDate: '2026-12-16',
};

let dosesOnHand: number;
let orders: Record<string, any>[];

const openDetails = (): void => {
  render(
    <ThemeProvider theme={createTheme()}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/in-person/appt-1/immunization/vaccine-details']}>
          <Routes>
            <Route path="/in-person/:id/immunization/:tabName" element={<Immunization />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>
  );
};
const card = async (orderId: string): Promise<ReturnType<typeof within>> =>
  within(
    (await screen.findAllByTestId(dataTestIds.immunizationPage.vaccineDetailsCard)).find(
      ({ id }) => id === `order-${orderId}`
    )!
  );
const lotPickerOf = async (orderId: string): Promise<HTMLElement> =>
  (await card(orderId)).findByRole('button', { name: /lot number/ });
const lotInputOf = async (orderId: string): Promise<HTMLElement> =>
  (await card(orderId)).findByRole('textbox', { name: 'lot number' });
const marStatusOf = (orderId: string): HTMLElement =>
  within(
    screen
      .getAllByTestId(dataTestIds.immunizationPage.marTableRow(orderId))
      .find((row) => within(row).queryByLabelText('delete') || within(row).queryByText(/cancelled/i))!
  ).getByTestId(dataTestIds.immunizationPage.marTableStatusCell);

describe("the lots on hand of another order's picker, on a page that stays open", () => {
  beforeEach(() => {
    execute.mockImplementation(async ({ id, ...input }: any) => {
      const order = orders.find((candidate) => candidate.id === input.orderId);
      switch (id) {
        case 'get-medication-inventory':
          return { output: { lots: dosesOnHand > 0 ? [{ ...LOT, onHand: dosesOnHand }] : [] } };
        case 'get-immunization-orders':
          return { output: { orders: structuredClone(orders) } };
        case 'administer-immunization-order':
          Object.assign(order!, { status: input.type, administrationDetails: input.administrationDetails });
          dosesOnHand -= 1;
          return { output: {} };
        case 'cancel-immunization-order':
          order!.status = 'cancelled';
          dosesOnHand += 1;
          return { output: {} };
        default:
          return { output: [] };
      }
    });
  });

  it('no longer offer a lot whose last dose was just administered', async () => {
    const user = userEvent.setup();
    dosesOnHand = 1;
    orders = [tdapOrder('order-1', 'pending', FROM_THE_LOT), tdapOrder('order-2', 'pending', {})];
    openDetails();
    expect(await lotPickerOf('order-2')).toBeInTheDocument();

    await user.click((await card('order-1')).getByTestId(dataTestIds.vaccineDetailsPage.administeredButton));
    await user.click(await screen.findByRole('button', { name: 'Mark as Administered' }));
    await waitFor(() => expect(marStatusOf('order-1')).toHaveTextContent(/administered/i));
    await user.click(screen.getByTestId(dataTestIds.immunizationPage.vaccineDetailsTab));

    expect(await lotInputOf('order-2')).toBeInTheDocument();
  });

  it('offer the dose that a deleted order returned', async () => {
    const user = userEvent.setup();
    dosesOnHand = 0;
    orders = [tdapOrder('order-1', 'administered', FROM_THE_LOT), tdapOrder('order-2', 'pending', {})];
    openDetails();
    expect(await lotInputOf('order-2')).toBeInTheDocument();

    await user.click((await card('order-1')).getByRole('button', { name: 'Delete Order' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete Order' }));
    await waitFor(() => expect(marStatusOf('order-1')).toHaveTextContent(/cancelled/i));
    await user.click(screen.getByTestId(dataTestIds.immunizationPage.vaccineDetailsTab));

    await user.click(await lotPickerOf('order-2'));
    expect(await screen.findByRole('option', { name: /AB1234.*1 dose/ })).toBeInTheDocument();
  });
});

describe('the lot of an order while the lots on hand load', () => {
  let inventoryRequest: { load: () => void; fail: () => void } | undefined;

  beforeEach(() => {
    inventoryRequest = undefined;
    execute.mockImplementation(({ id }: { id: string }) => {
      if (id === 'get-immunization-orders') return Promise.resolve({ output: { orders } });
      if (id !== 'get-medication-inventory') return Promise.resolve({ output: [] });
      return new Promise((resolve, reject) => {
        inventoryRequest = {
          load: () => resolve({ output: { lots: [LOT] } }),
          fail: () => reject(new Error('inventory request failed')),
        };
      });
    });
  });

  it('is shown but cannot be typed in until they are there to pick from', async () => {
    orders = [tdapOrder('order-1', 'pending', { lot: 'XY1' })];
    openDetails();
    const order = await card('order-1');

    expect(await order.findByRole('progressbar', { name: 'Loading lots on hand' })).toBeInTheDocument();
    expect(order.getByText('XY1')).toBeInTheDocument();
    expect(order.queryByRole('textbox', { name: 'lot number' })).not.toBeInTheDocument();

    inventoryRequest!.load();

    expect(await lotPickerOf('order-1')).toHaveTextContent('XY1');
    expect(order.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('can be typed in once they cannot be loaded', async () => {
    orders = [tdapOrder('order-1', 'pending', {})];
    openDetails();
    const order = await card('order-1');
    await order.findByRole('progressbar', { name: 'Loading lots on hand' });

    inventoryRequest!.fail();
    await userEvent.type(await lotInputOf('order-1'), 'XY987');

    expect(await lotInputOf('order-1')).toHaveValue('XY987');
    expect(order.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('can be typed in at once for an order placed before the catalog, which has no lots to load', async () => {
    const order = tdapOrder('order-1', 'pending', {});
    orders = [{ ...order, details: { ...order.details, medication: { id: '115', name: 'Tdap' } } }];
    openDetails();

    expect(await lotInputOf('order-1')).toBeInTheDocument();
    expect(inventoryRequest).toBeUndefined();
  });
});
