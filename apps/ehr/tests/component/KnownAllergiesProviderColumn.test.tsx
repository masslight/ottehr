import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactNode } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ============================================================================
// MOCKS
// ============================================================================

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useParams: () => ({ id: 'test-appointment-id' }),
    useSearchParams: () => [new URLSearchParams(), vi.fn()],
  };
});

const mockSetPartialChartData = vi.fn();
const mockChartDataSetState = vi.fn();
let mockChartData: Pick<GetChartDataResponse, 'allergies'> = {};

vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useSaveChartData: vi.fn(),
  useDeleteChartData: vi.fn(),
  useAppointmentData: () => ({
    appointment: {},
  }),
}));

vi.mock('../../src/features/visits/shared/hooks/useChartData', () => ({
  useChartData: () => ({
    chartData: mockChartData,
    setPartialChartData: mockSetPartialChartData,
    chartDataSetState: mockChartDataSetState,
  }),
}));

const mockAllergySearchData = [
  { id: 12345, name: 'Banana' },
  { id: 23456, name: 'Peanut' },
  { id: 34567, name: 'Penicillin' },
];

vi.mock('../../src/features/visits/shared/stores/appointment/appointment.queries', () => ({
  useGetAllergiesSearch: (search: string) => ({
    isFetching: false,
    data: search && search.length > 0 ? mockAllergySearchData : [],
  }),
  useTriggerErxPatientSync: () => ({
    triggerSync: vi.fn(),
  }),
}));

vi.mock('../../src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => ({
    isAppointmentReadOnly: false,
  }),
}));

const mockChartDataArrayValueOnSubmit = vi.fn();
let mockChartDataArrayValueIsLoadingThunk: () => boolean = () => false;

vi.mock('../../src/features/visits/shared/hooks/useChartDataArrayValue', () => ({
  useChartDataArrayValue: (key: string) => {
    if (key === 'allergies') {
      return {
        isLoading: mockChartDataArrayValueIsLoadingThunk(),
        onSubmit: mockChartDataArrayValueOnSubmit,
        values: mockChartData.allergies || [],
      };
    }
    return [];
  },
}));

const mockEnqueueSnackbar = vi.fn();
vi.mock('notistack', () => ({
  enqueueSnackbar: (...args: any[]) => mockEnqueueSnackbar(...args),
}));

let mockQuickPicks: { id?: string; name: string; allergyId?: number }[] = [];
vi.mock('../../src/hooks/useMergedQuickPicks', () => ({
  useMergedAllergyQuickPicks: () => ({ quickPicks: mockQuickPicks, loading: false, refetch: vi.fn() }),
}));

import { dataTestIds } from 'src/constants/data-test-ids';
import { GetChartDataResponse } from 'utils/lib/types/api/chart-data/get-chart-data.types';
import { KnownAllergiesProviderColumn } from '../../src/features/visits/shared/components/known-allergies/KnownAllergiesProviderColumn';
import {
  useDeleteChartData,
  useSaveChartData,
} from '../../src/features/visits/shared/stores/appointment/appointment.store';

// ============================================================================
// HELPERS
// ============================================================================

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>{children}</BrowserRouter>
    </QueryClientProvider>
  );
};

// ============================================================================
// TESTS
// ============================================================================

describe('KnownAllergiesProviderColumn', () => {
  let mockSaveMutate: ReturnType<typeof vi.fn>;
  let mockDeleteMutate: ReturnType<typeof vi.fn>;
  let capturedDeleteCallbacks: { onSuccess?: () => void; onError?: () => void };

  beforeEach(() => {
    vi.clearAllMocks();
    mockChartDataArrayValueIsLoadingThunk = () => false;
    mockChartData = {};
    mockQuickPicks = [];
    capturedDeleteCallbacks = {};

    mockSaveMutate = vi.fn();

    mockDeleteMutate = vi.fn((data, callbacks) => {
      capturedDeleteCallbacks = callbacks || {};
    });

    vi.mocked(useSaveChartData).mockReturnValue({
      mutate: mockSaveMutate,
      isPending: false,
    } as any);

    vi.mocked(useDeleteChartData).mockReturnValue({
      mutate: mockDeleteMutate,
      isPending: false,
    } as any);
  });

  const agentBlank = (): HTMLElement => screen.getByTestId(dataTestIds.allergies.knownAllergiesInput);
  const addButton = (): HTMLElement => screen.getByRole('button', { name: 'Add' });

  const searchAndPick = async (
    user: ReturnType<typeof userEvent.setup>,
    text: string,
    option: string
  ): Promise<void> => {
    await user.click(agentBlank());
    await user.type(screen.getByRole('combobox', { name: 'Agent/Substance' }), text);
    await user.click(await screen.findByRole('option', { name: option }, { timeout: 5_000 }));
  };

  describe('rendering', () => {
    it('shows the empty agent/substance blank and a disabled Add', () => {
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      expect(agentBlank()).toHaveTextContent('agent/substance');
      expect(addButton()).toBeDisabled();
      expect(screen.getByLabelText('Pick an agent/substance first')).toBeInTheDocument();
    });

    it('shows each allergy as a sentence with its name in bold', () => {
      mockChartData = {
        allergies: [{ name: 'Banana', current: true, lastUpdated: new Date().toISOString() }],
      };

      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      const item = screen.getAllByTestId(dataTestIds.allergies.knownAllergiesListItem)[0];
      expect(item.querySelector('strong')).toHaveTextContent('Banana');
      expect(item).toHaveTextContent(/^Banana\u2060?\./);
    });

    it('should show empty field when no allergy selected', () => {
      mockChartData = {};

      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      expect(() => screen.getAllByTestId(dataTestIds.allergies.knownAllergiesListItem)).toThrow(Error);
    });
  });

  describe('agent/substance menu', () => {
    it('lists the first 10 quick picks, then "Type to search more"', async () => {
      const user = userEvent.setup();
      mockQuickPicks = Array.from({ length: 12 }, (_, i) => ({
        id: `qp${i}`,
        name: `Pick ${String(i).padStart(2, '0')}`,
      }));
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(agentBlank());

      const quickPicks = screen.getByRole('listbox', { name: 'Quick picks' });
      expect(within(quickPicks).getAllByRole('option')).toHaveLength(10);
      expect(screen.getByText('Type to search more')).toBeInTheDocument();
      expect(screen.getByText('Type to search medications, foods and other substances')).toBeInTheDocument();
    });

    it('picking a quick pick fills the blank without saving; Add saves it', async () => {
      const user = userEvent.setup();
      mockQuickPicks = [{ id: 'qp1', name: 'Latex', allergyId: 42 }];
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(agentBlank());
      await user.click(screen.getByRole('option', { name: 'Latex' }));

      expect(agentBlank()).toHaveTextContent('Latex');
      expect(mockChartDataArrayValueOnSubmit).not.toHaveBeenCalled();

      await user.click(addButton());
      expect(mockChartDataArrayValueOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Latex', id: '42' })
      );
    });

    it('picking a search result fills the blank; Add saves it', { timeout: 30_000 }, async () => {
      const user = userEvent.setup();
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await searchAndPick(user, 'Bana', 'Banana');
      expect(agentBlank()).toHaveTextContent('Banana');

      await user.click(addButton());

      expect(mockChartDataArrayValueOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Banana', id: '12345' })
      );
      expect(mockSetPartialChartData).toHaveBeenCalledWith(
        expect.objectContaining({
          allergies: expect.arrayContaining([expect.objectContaining({ name: 'Banana' })]),
        }),
        { invalidateQueries: false }
      );
    });

    it('"Other" turns the blank into a text box; Add waits for a name', { timeout: 30_000 }, async () => {
      const user = userEvent.setup();
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await searchAndPick(user, 'Bana', 'Other');

      const otherInput = screen.getByPlaceholderText('Please specify');
      expect(addButton()).toBeDisabled();
      expect(screen.getByLabelText('Type the allergy name first')).toBeInTheDocument();

      await user.type(otherInput, 'Kiwi');
      await user.click(addButton());
      expect(mockChartDataArrayValueOnSubmit).toHaveBeenCalledWith(expect.objectContaining({ name: 'Other (Kiwi)' }));
    });

    it('clearing the "Other" text returns the empty blank', { timeout: 30_000 }, async () => {
      const user = userEvent.setup();
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await searchAndPick(user, 'Bana', 'Other');
      const otherInput = screen.getByPlaceholderText('Please specify');
      await user.type(otherInput, 'K');
      await user.clear(otherInput);

      expect(screen.queryByPlaceholderText('Please specify')).not.toBeInTheDocument();
      expect(agentBlank()).toHaveTextContent('agent/substance');
    });

    it('should rollback on save failure', { timeout: 30_000 }, async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [] };
      mockChartDataArrayValueOnSubmit.mockRejectedValueOnce(new Error('Server error'));
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await searchAndPick(user, 'Bana', 'Banana');
      await user.click(addButton());

      await waitFor(() => expect(mockSetPartialChartData).toHaveBeenLastCalledWith({ allergies: [] }));
    });
  });

  describe('removing allergy', () => {
    it('should call deleteChartData when clearing', async () => {
      const user = userEvent.setup();
      mockChartData = {
        allergies: [
          { resourceId: 'server-id-123', name: 'Banana', current: true, lastUpdated: new Date().toISOString() },
        ],
      };

      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      const bananaListItem = screen.getAllByTestId(dataTestIds.allergies.knownAllergiesListItem)[0];
      const deleteButton = within(bananaListItem).getByTestId(dataTestIds.allergies.knownAllergiesListItemDeleteButton);
      await user.click(deleteButton);

      expect(mockDeleteMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          allergies: expect.arrayContaining([expect.objectContaining({ name: 'Banana' })]),
        }),
        expect.any(Object)
      );
    });

    it('should clear local state when deleting', async () => {
      const user = userEvent.setup();
      mockChartData = {
        allergies: [
          { resourceId: 'server-id-123', name: 'Banana', current: true, lastUpdated: new Date().toISOString() },
        ],
      };

      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      const bananaListItem = screen.getAllByTestId(dataTestIds.allergies.knownAllergiesListItem)[0];
      const deleteButton = within(bananaListItem).getByTestId(dataTestIds.allergies.knownAllergiesListItemDeleteButton);
      await user.click(deleteButton);

      expect(mockChartDataSetState).toHaveBeenCalledWith(expect.anything(), { invalidateQueries: false });
    });

    it('should show error and rollback on delete failure', async () => {
      const user = userEvent.setup();
      mockChartData = {
        allergies: [
          { resourceId: 'server-id-123', name: 'Banana', current: true, lastUpdated: new Date().toISOString() },
        ],
      };

      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      const bananaListItem = screen.getAllByTestId(dataTestIds.allergies.knownAllergiesListItem)[0];
      const deleteButton = within(bananaListItem).getByTestId(dataTestIds.allergies.knownAllergiesListItemDeleteButton);
      await user.click(deleteButton);

      // Simulate server error
      capturedDeleteCallbacks.onError?.();

      expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
        expect.stringContaining('error'),
        expect.objectContaining({ variant: 'error' })
      );

      expect(mockChartDataSetState).toHaveBeenLastCalledWith(expect.anything());
    });
  });

  describe('disabled state', () => {
    it('disables the blank and Add while a new allergy saves, with the "Saving…" hover', () => {
      mockChartDataArrayValueIsLoadingThunk = () => true;

      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      expect(agentBlank()).toHaveAttribute('aria-disabled', 'true');
      expect(addButton()).toBeDisabled();
      expect(screen.getAllByLabelText('Saving…')).toHaveLength(2);
    });

    it('enables the blank when not loading', () => {
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      expect(agentBlank()).not.toHaveAttribute('aria-disabled');
    });
  });
});
