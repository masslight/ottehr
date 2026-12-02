/**
 * @vitest-environment jsdom
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';
import { ExamObservationDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { VisitNoteResponse } from 'utils/lib/types/api/chart-data/get-visit-note.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyVisitNote } from '../../../../../tests/component/helpers/emptyVisitNote';
import {
  useExamObservationsInitializationStore,
  useExamObservationsStore,
} from '../stores/appointment/exam-observations.store';
import {
  holdPendingObservationFields,
  resetPendingObservationFields,
} from '../stores/appointment/pending-observation-fields.store';
import { resetExamObservationsStore } from '../stores/appointment/reset-exam-observations';
import { resetRosObservationsStore } from '../stores/appointment/reset-ros-observations';
import {
  useRosObservationsInitializationStore,
  useRosObservationsStore,
} from '../stores/appointment/ros-observations.store';
import { useChartData } from './useChartData';

// useChartData is called by the visit layout, sidebar, header and more. It loads the exam and ROS
// stores from the chart, but must not subscribe to them: through the observation hooks it did, and
// every keystroke and save of an exam comment re-rendered all of those components.

vi.mock('react-router-dom', () => ({
  useParams: vi.fn().mockReturnValue({ id: 'appointment-123' }),
}));

vi.mock('src/hooks/useEvolveUser', () => ({
  default: vi.fn().mockReturnValue({ id: 'user-123' }),
}));

vi.mock('./useOystehrAPIClient', () => ({
  useOystehrAPIClient: vi.fn(),
}));

vi.mock('../stores/appointment/appointment.store', () => ({
  useAppointmentData: vi.fn().mockReturnValue({ encounter: { id: 'encounter-123' } }),
}));

const alert: ExamObservationDTO = { field: 'alert', value: true, resourceId: 'obs-alert' };
const fever: ExamObservationDTO = { field: 'fever', value: true, resourceId: 'obs-fever' };

const apiClient = {
  getVisitNote: vi.fn(),
  getChartSection: vi.fn(),
};

const wrapperFor =
  (queryClient: QueryClient) =>
  ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;

let queryClient: QueryClient;

beforeEach(async () => {
  vi.clearAllMocks();
  resetExamObservationsStore();
  resetRosObservationsStore();
  resetPendingObservationFields();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const { useOystehrAPIClient } = await import('./useOystehrAPIClient');
  vi.mocked(useOystehrAPIClient).mockReturnValue(apiClient as any);
  const note: VisitNoteResponse = emptyVisitNote({
    exam: { examObservations: [alert], rosObservations: [fever] },
  } as unknown as Partial<VisitNoteResponse>);
  apiClient.getVisitNote.mockImplementation(async () => note);
});

describe('useChartData({ shouldUpdateExams: true })', () => {
  it('loads the exam and ROS stores from the exam section', async () => {
    renderHook(() => useChartData({ shouldUpdateExams: true }), { wrapper: wrapperFor(queryClient) });

    await waitFor(() => expect(useExamObservationsInitializationStore.getState().hasInitialData).toBe(true));
    expect(useExamObservationsStore.getState()).toEqual({ alert });
    expect(useRosObservationsStore.getState()).toEqual({ fever });
    expect(useRosObservationsInitializationStore.getState().hasInitialData).toBe(true);
  });

  it('does not re-render its caller while an exam or ROS field is edited and saved', async () => {
    let renders = 0;
    renderHook(
      () => {
        renders++;
        return useChartData({ shouldUpdateExams: true });
      },
      { wrapper: wrapperFor(queryClient) }
    );
    await waitFor(() => expect(useExamObservationsInitializationStore.getState().hasInitialData).toBe(true));
    const rendersBefore = renders;

    let release = (): void => {};
    act(() => {
      release = holdPendingObservationFields(['general-comment']);
    });
    act(() =>
      useExamObservationsStore.setState({ 'general-comment': { field: 'general-comment', value: false, note: 'Well' } })
    );
    act(() => useRosObservationsStore.setState({ fever: { ...fever, value: false } }));
    act(() => release());

    expect(renders).toBe(rendersBefore);
  });
});
