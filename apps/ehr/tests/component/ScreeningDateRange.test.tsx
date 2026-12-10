import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import AskThePatient from 'src/features/visits/in-person/components/screening/AskThePatient';
import { ObservationDTO } from 'utils/lib/types/data/screening-questions/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const saveChartData = vi.fn(async () => ({ chartData: { observations: [] } }));

vi.mock('utils/lib/ottehr-config/screening-questions', () => ({
  patientScreeningQuestionsConfig: {
    fields: [{ id: 'travel-dates', type: 'dateRange', question: 'When did the patient travel?', fhirField: 'travel' }],
  },
}));

vi.mock('src/features/visits/shared/hooks/useChartData', () => ({
  useChartData: () => ({
    chartData: { observations: [] },
    updateObservation: vi.fn(),
    chartDataSetState: vi.fn(),
    isChartDataLoading: false,
  }),
}));

vi.mock('src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => ({ isAppointmentReadOnly: false }),
}));

vi.mock('src/features/visits/shared/hooks/useOystehrAPIClient', () => ({
  useOystehrAPIClient: () => ({ saveChartData }),
}));

vi.mock('src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({ encounter: { id: 'enc-1' } }),
  useDeleteChartData: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock('src/shared/hooks/useDebounce', () => ({
  useDebounce: () => ({ debounce: (fn: () => void) => fn(), clear: vi.fn() }),
}));

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));

const PLACEHOLDER = 'MM/DD/YYYY – MM/DD/YYYY';
// the calendar opens on the current month
const day = (dayOfMonth: number): DateTime => DateTime.now().set({ day: dayOfMonth });

const openCalendar = (): HTMLElement => {
  fireEvent.click(screen.getByPlaceholderText(PLACEHOLDER));
  return screen.getByRole('button', { name: 'Apply' }).closest('.MuiPopover-root') as HTMLElement;
};

const pickDay = (calendar: HTMLElement, dayOfMonth: number): void => {
  fireEvent.click(within(calendar).getByRole('gridcell', { name: String(dayOfMonth) }));
};

const savedObservations = (): ObservationDTO[] =>
  saveChartData.mock.calls.flatMap((call) => (call as unknown as [{ observations: ObservationDTO[] }])[0].observations);

describe('AskThePatient - date range question', () => {
  beforeEach(() => vi.clearAllMocks());

  it('saves the range picked in the calendar once Apply is clicked', async () => {
    render(<AskThePatient />);

    const calendar = openCalendar();
    pickDay(calendar, 10);
    pickDay(calendar, 14);
    expect(saveChartData).not.toHaveBeenCalled();
    fireEvent.click(within(calendar).getByRole('button', { name: 'Apply' }));

    await waitFor(() => expect(saveChartData).toHaveBeenCalled());
    expect(savedObservations().at(-1)).toMatchObject({
      field: 'travel',
      value: [day(10).toISODate(), day(14).toISODate()],
    });
    expect(screen.getByPlaceholderText(PLACEHOLDER)).toHaveValue(
      `${day(10).toFormat('MM/dd/yyyy')} – ${day(14).toFormat('MM/dd/yyyy')}`
    );
    await waitFor(() => expect(screen.queryByRole('gridcell', { name: '10' })).not.toBeInTheDocument());
  });

  it('asks for the end date when only a start was picked', () => {
    render(<AskThePatient />);

    const calendar = openCalendar();
    pickDay(calendar, 10);
    fireEvent.click(within(calendar).getByRole('button', { name: 'Apply' }));

    expect(enqueueSnackbar).toHaveBeenCalledWith('Please select both start and end dates.', { variant: 'warning' });
    expect(saveChartData).not.toHaveBeenCalled();
    // the calendar stays open for the second date
    expect(within(calendar).getByRole('gridcell', { name: '10' })).toBeInTheDocument();
  });

  it('drops a range that was picked but not applied', async () => {
    render(<AskThePatient />);

    const calendar = openCalendar();
    pickDay(calendar, 10);
    pickDay(calendar, 14);
    fireEvent.keyDown(calendar, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('gridcell', { name: '10' })).not.toBeInTheDocument());
    expect(enqueueSnackbar).toHaveBeenCalledWith(
      'Changes were not saved. Click "Apply" in the calendar to save your date selection.',
      { variant: 'warning' }
    );
    expect(screen.getByPlaceholderText(PLACEHOLDER)).toHaveValue('');
    expect(saveChartData).not.toHaveBeenCalled();
  });
});
