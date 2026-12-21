import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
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
let mockIsChartDataLoading = false;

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
    isChartDataLoading: mockIsChartDataLoading,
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

let mockReadOnly = false;
vi.mock('../../src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => ({
    isAppointmentReadOnly: mockReadOnly,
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
import { useCommandPaletteStore } from 'src/state/command-palette.store';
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
    mockIsChartDataLoading = false;
    mockChartData = {};
    mockQuickPicks = [];
    mockReadOnly = false;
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
    it('shows the empty agent/substance blank and an enabled Add', () => {
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      expect(agentBlank()).toHaveTextContent('agent/substance');
      expect(addButton()).toBeEnabled();
    });

    it('Add with nothing picked marks the agent/substance blank and saves nothing', async () => {
      const user = userEvent.setup();
      mockQuickPicks = [{ id: 'qp1', name: 'Latex', allergyId: 42 }];
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(addButton());
      expect(agentBlank()).toHaveAttribute('aria-invalid', 'true');
      expect(mockChartDataArrayValueOnSubmit).not.toHaveBeenCalled();

      await user.click(agentBlank());
      await user.click(screen.getByRole('option', { name: 'Latex' }));
      expect(agentBlank()).not.toHaveAttribute('aria-invalid');
    });

    it('shows each allergy as a sentence with its name in bold', () => {
      mockChartData = {
        allergies: [{ name: 'Banana', current: true, lastUpdated: new Date().toISOString() }],
      };

      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      const item = screen.getAllByTestId(dataTestIds.allergies.knownAllergiesListItem)[0];
      expect(item.querySelector('strong')).toHaveTextContent('Banana');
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

    it('shows the quick picks column left of the agents/substances', async () => {
      const user = userEvent.setup();
      mockQuickPicks = [{ id: 'qp1', name: 'Latex' }];
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(agentBlank());

      const [left, right] = screen.getAllByRole('listbox');
      expect(left).toHaveAccessibleName('Quick picks');
      expect(right).toHaveAccessibleName('Agents/Substances');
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

    it('asks for 3 or more letters before searching', async () => {
      const user = userEvent.setup();
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(agentBlank());
      await user.type(screen.getByRole('combobox', { name: 'Agent/Substance' }), 'pe');
      expect(screen.getByText('Type 3 or more letters to search')).toBeInTheDocument();
    });

    it('says when the practice has no quick picks', async () => {
      const user = userEvent.setup();
      mockQuickPicks = [];
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(agentBlank());
      expect(screen.getByText('No quick picks set up')).toBeInTheDocument();
    });

    it('the last search result adds the typed text as "Other (…)"', { timeout: 30_000 }, async () => {
      const user = userEvent.setup();
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await searchAndPick(user, 'Bana', 'Add “Bana”');
      expect(agentBlank()).toHaveTextContent('Other (Bana)');

      await user.click(addButton());
      expect(mockChartDataArrayValueOnSubmit).toHaveBeenCalledWith(expect.objectContaining({ name: 'Other (Bana)' }));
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

  describe('allergy list', () => {
    const savedAllergy = (current = true): NonNullable<typeof mockChartData.allergies>[number] => ({
      resourceId: 'server-id-123',
      name: 'Aspirin',
      current,
      lastUpdated: new Date().toISOString(),
    });

    it('an inactive allergy\'s chip offers "Mark current" and a click makes it current', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy(false)] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      const chip = screen.getByRole('button', { name: 'Inactive' });
      expect(chip.closest('[aria-label="Mark current"]')).not.toBeNull();
      await user.click(chip);
      expect(mockSaveMutate).toHaveBeenCalledWith(
        { allergies: [expect.objectContaining({ current: true })] },
        expect.any(Object)
      );
    });

    it('a current allergy\'s chip offers "Mark inactive"', () => {
      mockChartData = { allergies: [savedAllergy()] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      expect(screen.getByRole('button', { name: 'Current' }).closest('[aria-label="Mark inactive"]')).not.toBeNull();
    });

    it('disables the status chip while its allergy saves, with the "Saving…" hover', () => {
      vi.mocked(useSaveChartData).mockReturnValue({ mutate: mockSaveMutate, isPending: true } as any);
      mockChartData = { allergies: [savedAllergy()] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      const chip = screen.getByRole('button', { name: 'Current' });
      expect(chip).toHaveAttribute('aria-disabled', 'true');
      expect(chip.closest('[aria-label="Saving…"]')).not.toBeNull();
    });

    it('an inactive allergy keeps its "Notes for inactive allergy" box', () => {
      mockChartData = { allergies: [{ ...savedAllergy(false), note: 'Outgrew it' }] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      expect(screen.getByLabelText('Notes for inactive allergy')).toHaveValue('Outgrew it');
    });

    it("the search bar's Add Allergy saves its pick and keeps the grey box's pick", async () => {
      const user = userEvent.setup();
      mockQuickPicks = [
        { id: 'qp1', name: 'Latex', allergyId: 42 },
        { id: 'qp2', name: 'Peanut', allergyId: 43 },
      ];
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(agentBlank());
      await user.click(screen.getByRole('option', { name: 'Latex' }));

      const peanut = useCommandPaletteStore
        .getState()
        .sources['allergy-quick-picks'].items.find((item) => item.label === 'Peanut');
      await act(async () => peanut?.onSelect());

      expect(mockChartDataArrayValueOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Peanut', id: '43' })
      );
      expect(agentBlank()).toHaveTextContent('Latex');
    });

    it('Add clears the picked agent/substance once saved', async () => {
      const user = userEvent.setup();
      mockQuickPicks = [{ id: 'qp1', name: 'Latex', allergyId: 42 }];
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(agentBlank());
      await user.click(screen.getByRole('option', { name: 'Latex' }));
      await user.click(addButton());

      await waitFor(() => expect(agentBlank()).toHaveTextContent('agent/substance'));
    });

    it('read-only shows the name, "Current" or "Inactive", and the note', () => {
      mockReadOnly = true;
      mockChartData = {
        allergies: [savedAllergy(), { ...savedAllergy(false), resourceId: 'b', name: 'Eggs', note: 'Outgrew it' }],
      };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      const items = screen.getAllByTestId(dataTestIds.allergies.knownAllergiesListItem).map((item) => item.textContent);
      expect(items).toEqual(expect.arrayContaining(['Aspirin | Current', 'Eggs | Inactive | Note: Outgrew it']));
      expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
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

    it('shows the "Loading…" hover, not "Saving…", while the allergies first load', () => {
      mockIsChartDataLoading = true;
      mockChartDataArrayValueIsLoadingThunk = () => true;

      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      expect(agentBlank()).toHaveAttribute('aria-disabled', 'true');
      expect(addButton()).toBeDisabled();
      expect(screen.getAllByLabelText('Loading…')).toHaveLength(2);
      expect(screen.queryByLabelText('Saving…')).toBeNull();
    });

    it('closes the open agent/substance menu once a save starts', async () => {
      const user = userEvent.setup();
      const { rerender } = render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(agentBlank());
      expect(screen.getByRole('combobox', { name: 'Agent/Substance' })).toBeInTheDocument();

      mockChartDataArrayValueIsLoadingThunk = () => true;
      rerender(<KnownAllergiesProviderColumn />);

      await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Agent/Substance' })).toBeNull());
    });

    it('enables the blank when not loading', () => {
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      expect(agentBlank()).not.toHaveAttribute('aria-disabled');
    });
  });
});
