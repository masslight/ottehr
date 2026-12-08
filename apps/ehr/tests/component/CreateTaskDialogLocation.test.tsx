import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const createManualTask = vi.hoisted(() => vi.fn());
const patient = { resourceType: 'Patient', id: 'patient-1', name: [{ given: ['Perseus'], family: 'Abingdon' }] };

const pendingVisits = vi.hoisted(() => new Set<string>());
const failedVisits = vi.hoisted(() => new Set<string>());

const visits: Record<string, { dateTime: string; location?: string }> = {
  'appt-open': { dateTime: '2026-11-10T12:00:00Z', location: 'Open Visit Clinic' },
  'appt-north': { dateTime: '2026-11-11T12:00:00Z', location: 'North Clinic' },
  'appt-virtual': { dateTime: '2026-11-12T12:00:00Z' },
  'appt-failed': { dateTime: '2026-11-13T12:00:00Z', location: 'Failed Visit Clinic' },
};

vi.mock('src/components/input/PatientSelectInput', () => ({ PatientSelectInput: () => null }));
vi.mock('src/components/input/EmployeeSelectInput', () => ({ EmployeeSelectInput: () => null }));
vi.mock('src/components/input/LocationSelectInput', async () => {
  const { useFormContext, useWatch } = await vi.importActual<typeof import('react-hook-form')>('react-hook-form');
  return {
    LocationSelectInput: ({ name, required, disabled }: { name: string; required?: boolean; disabled?: boolean }) => {
      const { setValue } = useFormContext();
      const value = useWatch({ name });
      return (
        <div>
          <span data-testid="location-value">{value?.name ?? ''}</span>
          <span data-testid="location-required">{String(!!required)}</span>
          <button type="button" disabled={disabled} onClick={() => setValue(name, null)}>
            clear location
          </button>
        </div>
      );
    },
  };
});
vi.mock('src/features/visits/in-person/hooks/useTasks', () => ({
  useCreateManualTask: () => ({ mutateAsync: createManualTask }),
}));
vi.mock('src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: (appointmentId?: string) => {
    const visit = appointmentId ? visits[appointmentId] : undefined;
    if (!visit) return { isLoading: false, isPending: false };
    if (pendingVisits.has(appointmentId!)) return { isLoading: true, isPending: true };
    if (failedVisits.has(appointmentId!)) return { isLoading: false, isPending: false, error: new Error('failed') };
    return {
      appointment: { resourceType: 'Appointment', id: appointmentId },
      patient: appointmentId === 'appt-open' ? patient : undefined,
      encounter: { resourceType: 'Encounter', id: `enc-${appointmentId}` },
      location: visit.location
        ? { resourceType: 'Location', id: `loc-${appointmentId}`, name: visit.location }
        : undefined,
      isLoading: false,
      isPending: false,
    };
  },
}));
vi.mock('src/hooks/useGetPatientVisitHistory', () => ({
  useGetPatientVisitHistory: () => ({
    data: {
      visits: Object.entries(visits).map(([appointmentId, { dateTime }]) => ({
        appointmentId,
        type: 'walk-in',
        dateTime,
      })),
    },
    isLoading: false,
  }),
}));
vi.mock('src/features/external-labs/components/labs-orders/usePatientLabOrders', () => ({
  usePatientLabOrders: () => ({ groupedLabOrdersForChartTable: undefined, loading: false }),
}));
vi.mock('src/features/in-house-labs/components/orders/useInHouseLabOrders', () => ({
  useInHouseLabOrders: () => ({ labOrders: [], loading: false }),
}));
vi.mock('src/features/nursing-orders/components/orders/useNursingOrders', () => ({
  useGetNursingOrders: () => ({ nursingOrders: [], loading: false }),
}));
vi.mock('src/features/radiology/components/usePatientRadiologyOrders', () => ({
  usePatientRadiologyOrders: () => ({ orders: [], loading: false }),
}));
vi.mock('src/features/visits/shared/hooks/useChartData', () => ({
  useChartData: () => ({ chartData: undefined, isLoading: false }),
}));
vi.mock('src/features/visits/shared/stores/appointment/appointment.queries', () => ({
  useGetMedicationOrders: () => ({ data: undefined, isLoading: false }),
}));
vi.mock('src/features/visits/in-person/hooks/useImmunization', () => ({
  useGetImmunizationOrders: () => ({ data: undefined, isLoading: false }),
}));
vi.mock('src/features/dme/dme.queries', () => ({
  useDmeOrders: () => ({ data: undefined, isLoading: false }),
}));

import { CreateTaskDialog } from '../../src/features/tasks/components/CreateTaskDialog';

const renderDialog = (pathname: string): void => {
  const dialog = (
    <CreateTaskDialog open handleClose={vi.fn()} initialPatient={{ id: patient.id, name: 'Perseus Abingdon' }} />
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[pathname]}>
        <Routes>
          <Route path="/tasks" element={dialog} />
          <Route path="/in-person/:id/*" element={dialog} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
};

const choose = async (label: RegExp, option: string | RegExp): Promise<void> => {
  await userEvent.click(screen.getByRole('combobox', { name: label }));
  await userEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: option }));
};

const locationValue = (): string => screen.getByTestId('location-value').textContent ?? '';

describe('New Task location', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pendingVisits.clear();
    failedVisits.clear();
  });

  it('creates a task with only a category and a title, without a location', async () => {
    renderDialog('/tasks');

    expect(screen.getByTestId('location-required')).toHaveTextContent('false');
    await choose(/^Category/, 'Other');
    await userEvent.type(screen.getByRole('textbox', { name: /^Title/ }), 'Call the lab');
    await userEvent.click(screen.getByRole('button', { name: 'Create new task' }));

    expect(createManualTask).toHaveBeenCalledTimes(1);
    expect(createManualTask.mock.calls[0][0].location).toBeNull();
  });

  it('prefills the location of the visit the dialog is opened from', async () => {
    renderDialog('/in-person/appt-open/progress-note');

    expect(await screen.findByText('Open Visit Clinic')).toBeInTheDocument();
  });

  it('keeps the prefilled location cleared once staff clear it', async () => {
    renderDialog('/in-person/appt-open/progress-note');
    expect(await screen.findByText('Open Visit Clinic')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'clear location' }));
    await choose(/^Category/, 'Other');

    expect(locationValue()).toBe('');
  });

  it('fills the location of the visit staff select on the Tasks page', async () => {
    renderDialog('/tasks');
    expect(locationValue()).toBe('');

    await choose(/^Visit/, /11\/11\/2026/);

    expect(locationValue()).toBe('North Clinic');
  });

  it('replaces the location with the newly selected visit, even after staff cleared it', async () => {
    renderDialog('/tasks');
    await choose(/^Visit/, /11\/10\/2026/);
    expect(locationValue()).toBe('Open Visit Clinic');

    await userEvent.click(screen.getByRole('button', { name: 'clear location' }));
    await choose(/^Visit/, /11\/11\/2026/);

    expect(locationValue()).toBe('North Clinic');
  });

  it('replaces the location of the chart visit when staff pick another visit', async () => {
    renderDialog('/in-person/appt-open/progress-note');
    expect(await screen.findByText('Open Visit Clinic')).toBeInTheDocument();

    await choose(/^Visit/, /11\/11\/2026/);

    expect(locationValue()).toBe('North Clinic');
  });

  it('leaves the location empty for a virtual visit without a physical location', async () => {
    renderDialog('/tasks');
    await choose(/^Visit/, /11\/11\/2026/);
    expect(locationValue()).toBe('North Clinic');

    await choose(/^Visit/, /11\/12\/2026/);

    expect(locationValue()).toBe('');
  });

  it('keeps Create new task disabled until the selected visit has loaded', async () => {
    pendingVisits.add('appt-north');
    renderDialog('/tasks');
    await choose(/^Category/, 'Other');
    await userEvent.type(screen.getByRole('textbox', { name: /^Title/ }), 'Call');
    await choose(/^Visit/, /11\/11\/2026/);

    expect(screen.getByRole('button', { name: 'Create new task' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'clear location' })).toBeDisabled();
    expect(locationValue()).toBe('');

    pendingVisits.delete('appt-north');
    await userEvent.type(screen.getByRole('textbox', { name: /^Title/ }), ' back');

    expect(locationValue()).toBe('North Clinic');
    expect(screen.getByRole('button', { name: 'Create new task' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'clear location' })).toBeEnabled();
  });

  it('fills the location of a visit staff return to before the other visit has loaded', async () => {
    pendingVisits.add('appt-north');
    renderDialog('/tasks');
    await choose(/^Visit/, /11\/10\/2026/);
    await userEvent.click(screen.getByRole('button', { name: 'clear location' }));
    await choose(/^Visit/, /11\/11\/2026/);

    await choose(/^Visit/, /11\/10\/2026/);

    expect(locationValue()).toBe('Open Visit Clinic');
  });

  it('keeps the location when the selected visit fails to load', async () => {
    failedVisits.add('appt-failed');
    renderDialog('/tasks');
    await choose(/^Visit/, /11\/11\/2026/);
    expect(locationValue()).toBe('North Clinic');

    await choose(/^Visit/, /11\/13\/2026/);

    expect(locationValue()).toBe('North Clinic');
    expect(screen.getByRole('button', { name: 'clear location' })).toBeEnabled();
  });

  it('creates the task without a location when staff clear the prefilled one', async () => {
    renderDialog('/tasks');
    await choose(/^Visit/, /11\/11\/2026/);
    await userEvent.click(screen.getByRole('button', { name: 'clear location' }));
    await choose(/^Category/, 'Other');
    await userEvent.type(screen.getByRole('textbox', { name: /^Title/ }), 'Call back');
    await userEvent.click(screen.getByRole('button', { name: 'Create new task' }));

    expect(createManualTask).toHaveBeenCalledTimes(1);
    expect(createManualTask.mock.calls[0][0]).toMatchObject({ appointmentId: 'appt-north', location: null });
  });
});
