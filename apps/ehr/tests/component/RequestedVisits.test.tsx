import { createTheme, ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactElement } from 'react';
import { EXAMPLE_REQUEST_TAG_SYSTEM } from 'utils/lib/types/data/billing/example-requests';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createSlot: vi.fn(),
  createAppointment: vi.fn(),
  getProcedureQuickPicks: vi.fn(),
  saveChartData: vi.fn(),
  snackbar: vi.fn(),
  getResource: vi.fn(),
  search: vi.fn(),
}));
const clients = vi.hoisted(() => ({
  oystehr: {
    fhir: {
      get: mocks.getResource,
      search: mocks.search,
    },
  },
  oystehrZambda: { config: { accessToken: 'token' } },
}));

vi.mock('src/api/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createSlot: mocks.createSlot,
  createAppointment: mocks.createAppointment,
  getProcedureQuickPicks: mocks.getProcedureQuickPicks,
  getRadiologyQuickPicks: async () => ({ quickPicks: [{ id: 'rad-1', name: 'Chest X-ray' }] }),
  getInHouseMedicationQuickPicks: async () => ({ quickPicks: [{ id: 'med-1', name: 'Tdap 0.5 mL' }] }),
}));
vi.mock('src/hooks/useAppClients', () => ({ useApiClients: () => clients }));
vi.mock('src/hooks/useServiceCategoryAbbreviation', () => ({
  useServiceCategoryAbbreviationResolver: () => () => 'OM',
}));
vi.mock('src/features/visits/shared/hooks/useOystehrAPIClient', () => ({
  useOystehrAPIClient: () => ({
    saveChartData: mocks.saveChartData,
    getCreateInHouseLabOrderResources: async () => ({ labs: [{ adUrl: 'lab-1', name: 'Urine Drug Cup' }] }),
  }),
}));
vi.mock('src/rcm/state/charge-masters/charge-master.queries', () => ({
  useListChargeMastersQuery: () => ({
    isLoading: false,
    data: [
      {
        resourceType: 'ChargeItemDefinition',
        id: 'cm-1',
        status: 'active',
        title: 'Acme Rates',
        useContext: [{ valueReference: { reference: 'Organization/acme' } }],
        propertyGroup: [
          {
            priceComponent: [
              { code: { coding: [{ system: 'http://www.ama-assn.org/go/cpt', code: '12345', display: 'Acme exam' }] } },
            ],
          },
        ],
      },
    ],
  }),
}));
vi.mock('src/rcm/state/employers/employers.queries', () => ({
  useEmployersQuery: () => ({ data: [{ resourceType: 'Organization', id: 'acme' }] }),
}));
vi.mock('notistack', () => ({ enqueueSnackbar: mocks.snackbar }));

import RequestsMappingsPage from '../../src/features/admin/RequestsMappingsPage';
import { RequestedItemsCard } from '../../src/features/visits/requested/RequestedItemsCard';
import { useRequestedVisits, useRequestedVisitsStore } from '../../src/features/visits/requested/requestedVisits';
import RequestedVisitsTable from '../../src/features/visits/requested/RequestedVisitsTable';
import { useRequestMappingsStore } from '../../src/features/visits/requested/requestMappings';
import { useFillBookedRequest } from '../../src/features/visits/requested/useArriveRequestedVisit';
import { VisitRequestChip } from '../../src/features/visits/requested/VisitRequestChip';

const onArrived = vi.fn();
const Board = ({ locationId }: { locationId?: string }): ReactElement => (
  <RequestedVisitsTable requests={useRequestedVisits([])} locationId={locationId} updateAppointments={onArrived} />
);
const renderUi = (ui: ReactElement): void => {
  render(
    <ThemeProvider theme={createTheme()}>
      <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
    </ThemeProvider>
  );
};
const bookedAppointment = {
  resourceType: 'Appointment',
  id: 'appt-1',
  meta: { tag: [{ system: EXAMPLE_REQUEST_TAG_SYSTEM, code: 'req-1012' }] },
};
const ArriveBooked = (): ReactElement => {
  const fillBookedRequest = useFillBookedRequest();
  return <button onClick={() => void fillBookedRequest('appt-1', 'enc-booked')}>Check in</button>;
};
const arrive = async (name: RegExp): Promise<void> => {
  const row = screen.getByText(name).closest('tr')!;
  await userEvent.click(within(row).getByRole('button', { name: 'Arrived' }));
};

describe('requested visits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useRequestedVisitsStore.setState({ arrivals: [] });
    useRequestMappingsStore.setState({ mappingsByChargeMaster: {} });
    mocks.getResource.mockResolvedValue({ resourceType: 'Location', id: 'loc-1', name: 'Austin North' });
    mocks.search.mockImplementation(async ({ resourceType }) => ({
      unbundle: () => (resourceType === 'Location' ? [{ resourceType: 'Schedule', id: 'schedule-1' }] : []),
    }));
    mocks.createSlot.mockResolvedValue({ id: 'slot-1' });
    mocks.createAppointment.mockResolvedValue({ encounterId: 'enc-1' });
    mocks.getProcedureQuickPicks.mockResolvedValue({
      quickPicks: [{ id: 'proc-1', name: 'Snellen quick pick', procedureType: 'vision', complications: 'None' }],
    });
    mocks.saveChartData.mockImplementation(async ({ cptCodes }) => ({
      chartData: { cptCodes: cptCodes?.map((code: object, i: number) => ({ ...code, resourceId: `cpt-${i}` })) },
    }));
  });

  it('creates the visit and fills in billing codes, procedures and tests on arrival', async () => {
    renderUi(<Board locationId="loc-1" />);
    await arrive(/Hollings/);
    await waitFor(() => expect(onArrived).toHaveBeenCalled());

    expect(mocks.createAppointment.mock.calls[0][1].patient).toMatchObject({ reasonForVisit: 'Physical' });
    const [codes, procedures] = mocks.saveChartData.mock.calls.map(([input]) => input);
    expect(codes.cptCodes.map(({ code }: { code: string }) => code)).toEqual(['99455', '99173', '80305', '82075']);
    expect(procedures.procedures.map((item: { procedureType: string }) => item.procedureType)).toEqual([
      'Non-DOT physical',
      "Visual acuity, Snellen's chart",
    ]);
    expect(screen.queryByText(/Hollings/)).not.toBeInTheDocument();

    renderUi(<RequestedItemsCard encounterId="enc-1" type="tests" />);
    expect(screen.getByText('Breath alcohol')).toBeInTheDocument();
  });

  it('keeps the request when the visit cannot be created', async () => {
    mocks.createAppointment.mockRejectedValue(new Error('nope'));
    renderUi(<Board locationId="loc-1" />);
    await arrive(/Hollings/);
    await waitFor(() => expect(mocks.snackbar).toHaveBeenCalled());
    expect(screen.getByText(/Hollings/)).toBeInTheDocument();
    expect(mocks.saveChartData).not.toHaveBeenCalled();
  });

  it('does not create a second visit when only filling the chart fails', async () => {
    mocks.saveChartData.mockRejectedValue(new Error('nope'));
    renderUi(<Board locationId="loc-1" />);
    await arrive(/Hollings/);
    await waitFor(() => expect(onArrived).toHaveBeenCalled());
    expect(screen.queryByText(/Hollings/)).not.toBeInTheDocument();
    expect(mocks.snackbar.mock.calls[0][1]).toEqual({ variant: 'warning' });
  });

  it('takes a request off the list once the patient booked it', async () => {
    mocks.search.mockResolvedValue({ unbundle: () => [bookedAppointment] });
    renderUi(<Board locationId="loc-1" />);
    await waitFor(() => expect(screen.queryByText(/Hollings/)).not.toBeInTheDocument());
    expect(screen.getByText(/Morrison/)).toBeInTheDocument();
  });

  it('fills in the chart once when a patient who booked from a request arrives', async () => {
    mocks.getResource.mockResolvedValue(bookedAppointment);
    renderUi(<ArriveBooked />);
    await userEvent.click(screen.getByText('Check in'));
    await waitFor(() => expect(mocks.snackbar).toHaveBeenCalled());
    expect(mocks.saveChartData.mock.calls[0][0]).toMatchObject({ encounterId: 'enc-booked' });
    expect(useRequestedVisitsStore.getState().arrivals).toMatchObject([
      { requestId: 'req-1012', encounterId: 'enc-booked' },
    ]);

    await userEvent.click(screen.getByText('Check in'));
    expect(useRequestedVisitsStore.getState().arrivals).toHaveLength(1);
  });

  it('leaves other pre-booked visits alone on arrival', async () => {
    mocks.getResource.mockResolvedValue({ resourceType: 'Appointment', id: 'appt-1' });
    renderUi(<ArriveBooked />);
    await userEvent.click(screen.getByText('Check in'));
    await waitFor(() => expect(mocks.getResource).toHaveBeenCalled());
    expect(mocks.saveChartData).not.toHaveBeenCalled();
    expect(useRequestedVisitsStore.getState().arrivals).toEqual([]);
  });

  it('asks for a location before creating a visit', async () => {
    renderUi(<Board />);
    await arrive(/Hollings/);
    expect(mocks.createSlot).not.toHaveBeenCalled();
  });

  it('uses the quick picks chosen on the mappings page instead of the service itself', async () => {
    renderUi(<RequestsMappingsPage />);
    const pick = async (label: string, option: string): Promise<void> => {
      await userEvent.click(screen.getByLabelText(label));
      await userEvent.click(await screen.findByRole('option', { name: option }));
      await userEvent.keyboard('{Escape}');
    };
    await pick('Tests for Non-DOT physical', 'Urine Drug Cup');
    await pick('Tests for Non-DOT physical', 'Chest X-ray');
    await pick('Medications for Non-DOT physical', 'Tdap 0.5 mL');
    await pick('Procedures for Non-DOT physical', 'Snellen quick pick');

    renderUi(<Board locationId="loc-1" />);
    await arrive(/Morrison/);
    await waitFor(() => expect(onArrived).toHaveBeenCalled());

    const [arrival] = useRequestedVisitsStore.getState().arrivals;
    expect(arrival.tests.map(({ name }) => name)).toEqual(['Urine Drug Cup', 'Chest X-ray']);
    expect(arrival.medications.map(({ name }) => name)).toEqual(['Tdap 0.5 mL', 'Tetanus-diphtheria (Tdap) vaccine']);
    const { procedures } = mocks.saveChartData.mock.calls[1][0];
    expect(procedures).toHaveLength(1);
    expect(procedures[0].procedureType).toBe('vision');
    expect(procedures[0]).not.toHaveProperty('complications');
  }, 30000);

  it("keeps each charge master's mappings apart", async () => {
    renderUi(<RequestsMappingsPage />);
    await userEvent.click(screen.getByLabelText('Charge Master'));
    await userEvent.click(await screen.findByRole('option', { name: 'Acme Rates' }));
    expect(screen.getByText('12345')).toBeInTheDocument();
    expect(screen.queryByText('Non-DOT physical')).not.toBeInTheDocument();

    await userEvent.click(screen.getByLabelText('Tests for Acme exam'));
    await userEvent.click(await screen.findByRole('option', { name: 'Urine Drug Cup' }));
    const { mappingsByChargeMaster } = useRequestMappingsStore.getState();
    expect(Object.keys(mappingsByChargeMaster)).toEqual(['cm-1']);
    expect(mappingsByChargeMaster['cm-1']?.['12345']?.tests).toEqual([{ id: 'lab-1', name: 'Urine Drug Cup' }]);
  });

  it('shows the request, without prices, only on visits that came from one', async () => {
    useRequestedVisitsStore.setState({
      arrivals: [{ requestId: 'req-1010', encounterId: 'enc-1', arrivedOn: '2026-01-01', tests: [], medications: [] }],
    });
    renderUi(<VisitRequestChip encounterId="enc-2" />);
    expect(screen.queryByText('Request')).not.toBeInTheDocument();

    renderUi(<VisitRequestChip encounterId="enc-1" />);
    await userEvent.hover(screen.getByText('Request'));
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent('Pre-Employment Fitness Physical & Testing');
    expect(tooltip).toHaveTextContent('Audiogram, annual');
    expect(tooltip).not.toHaveTextContent('$');
  });
});
