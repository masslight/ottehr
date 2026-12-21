import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
const mockTriggerSync = vi.fn();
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
    triggerSync: mockTriggerSync,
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
  const greyBoxReactionBlank = (): HTMLElement =>
    screen.getAllByTestId(dataTestIds.allergies.knownAllergiesReactionBlank).at(-1)!;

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

  describe('reactions', () => {
    const savedAllergy = (
      reactions?: string[],
      current = true
    ): NonNullable<typeof mockChartData.allergies>[number] => ({
      resourceId: 'server-id-123',
      name: 'Aspirin',
      current,
      reactions,
      lastUpdated: new Date().toISOString(),
    });
    const reactionBlank = (index = 0): HTMLElement =>
      screen.getAllByTestId(dataTestIds.allergies.knownAllergiesReactionBlank)[index];
    const option = (name: string | RegExp): HTMLElement => screen.getByRole('option', { name });

    it('shows the empty "reaction" blank, filled ones in dark blue, and red for a life-threatening reaction', () => {
      mockChartData = {
        allergies: [
          savedAllergy(['itching', 'hives', 'rash']),
          { ...savedAllergy(['anaphylaxis', 'hives']), resourceId: 'b' },
        ],
      };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      expect(reactionBlank(0)).toHaveTextContent('hives, itching and rash');
      expect(reactionBlank(0)).toHaveStyle({ color: 'rgb(21, 101, 192)' });
      expect(reactionBlank(1)).toHaveTextContent('anaphylaxis and hives');
      expect(reactionBlank(1)).toHaveStyle({ color: 'rgb(198, 40, 40)' });
      expect(reactionBlank(2)).toHaveTextContent(/^reaction$/);
      expect(reactionBlank(2)).toHaveStyle({ borderStyle: 'dashed' });
    });

    it('lists the reactions alphabetically, red rows for the dangerous ones, "unknown" last', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy(['hives'])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      const rows = within(screen.getByRole('listbox', { name: 'Reactions' })).getAllByRole('option');
      expect(rows.map((row) => row.textContent)).toEqual([
        'anaphylaxis',
        'diarrhea',
        'hives',
        'itching',
        'nausea / vomiting',
        'rash',
        'runny nose',
        'shortness of breath',
        'sneezing',
        'swelling',
        'swelling (angioedema)',
        'upset stomach',
        'wheezing',
        'unknown / patient unsure',
      ]);
      expect(option('hives')).toHaveAttribute('aria-selected', 'true');
      expect(within(option('anaphylaxis')).getByText('anaphylaxis')).toHaveStyle({ color: 'rgb(198, 40, 40)' });
      expect(within(option('swelling')).getByText('swelling')).not.toHaveStyle({ color: 'rgb(198, 40, 40)' });
      expect(within(option('upset stomach')).getByText('upset stomach')).not.toHaveStyle({ color: 'rgb(198, 40, 40)' });
    });

    it('saves the whole allergy with its reactions when the list closes', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy(['hives'], false)] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      await user.click(option('rash'));
      await user.click(option('itching'));
      expect(mockSaveMutate).not.toHaveBeenCalled();
      expect(reactionBlank()).toHaveTextContent('hives, itching and rash');

      await user.click(document.body);

      expect(mockSaveMutate).toHaveBeenCalledTimes(1);
      expect(mockSaveMutate).toHaveBeenCalledWith(
        {
          allergies: [
            expect.objectContaining({ name: 'Aspirin', current: false, reactions: ['hives', 'itching', 'rash'] }),
          ],
        },
        expect.any(Object)
      );
    });

    it('"unknown / patient unsure" clears every other reaction and closes the list', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy(['hives', 'swollen lips'])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      await user.click(option('unknown / patient unsure'));

      expect(screen.queryByRole('listbox', { name: 'Reactions' })).not.toBeInTheDocument();
      expect(reactionBlank()).toHaveTextContent(/^unknown$/);
      expect(mockSaveMutate).toHaveBeenCalledWith(
        { allergies: [expect.objectContaining({ reactions: ['unknown / patient unsure'] })] },
        expect.any(Object)
      );
    });

    it('unpicking "unknown / patient unsure" keeps the list open and saves nothing yet', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy(['unknown / patient unsure'])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      await user.click(option('unknown / patient unsure'));

      expect(screen.getByRole('listbox', { name: 'Reactions' })).toBeInTheDocument();
      expect(option('unknown / patient unsure')).toHaveAttribute('aria-selected', 'false');
      expect(mockSaveMutate).not.toHaveBeenCalled();

      await user.click(option('hives'));
      await user.click(document.body);
      expect(mockSaveMutate).toHaveBeenCalledWith(
        { allergies: [expect.objectContaining({ reactions: ['hives'] })] },
        expect.any(Object)
      );
    });

    it('typing narrows the list and "Add “…”" adds a typed reaction, kept as typed', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy([])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      const search = screen.getByRole('combobox', { name: 'Reaction' });
      await user.type(search, 'hiv');
      expect(option('hives')).toBeInTheDocument();
      expect(option('Add “hiv”')).toBeInTheDocument();

      await user.clear(search);
      await user.type(search, 'Hives');
      expect(screen.queryByRole('option', { name: /^Add/ })).not.toBeInTheDocument();

      await user.clear(search);
      await user.type(search, 'Swollen Lips');
      await user.click(option('Add “Swollen Lips”'));
      expect(search).toHaveValue('');
      expect(search).toHaveFocus();
      await user.type(search, 'rash');
      await user.click(option('rash'));
      expect(search).toHaveFocus();
      await user.clear(search);
      expect(option('Swollen Lips')).toHaveAttribute('aria-selected', 'true');

      await user.click(document.body);
      expect(mockSaveMutate).toHaveBeenCalledWith(
        { allergies: [expect.objectContaining({ reactions: ['rash', 'Swollen Lips'] })] },
        expect.any(Object)
      );
    });

    it('search matches reaction names only, ignoring capitals', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy([])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      const search = screen.getByRole('combobox', { name: 'Reaction' });
      const rows = (): (string | null)[] =>
        within(screen.getByRole('listbox', { name: 'Reactions' }))
          .getAllByRole('option')
          .map((row) => row.textContent);

      await user.type(search, 'HIVES');
      expect(rows()).toEqual(['hives']);

      await user.clear(search);
      await user.type(search, 'Urticaria');
      expect(rows()).toEqual(['Add “Urticaria”']);

      await user.clear(search);
      await user.type(search, 'stomach');
      await user.click(option('upset stomach'));
      await user.click(document.body);
      expect(mockSaveMutate).toHaveBeenCalledWith(
        { allergies: [expect.objectContaining({ reactions: ['upset stomach'] })] },
        expect.any(Object)
      );
    });

    it('"unknown / patient unsure" shows only while the search is empty or matches it', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy([])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      const search = screen.getByRole('combobox', { name: 'Reaction' });
      expect(option('unknown / patient unsure')).toBeInTheDocument();
      expect(within(screen.getByRole('listbox', { name: 'Reactions' })).getByRole('separator')).toBeInTheDocument();

      await user.type(search, 'rash');
      expect(screen.queryByRole('option', { name: 'unknown / patient unsure' })).not.toBeInTheDocument();
      expect(within(screen.getByRole('listbox', { name: 'Reactions' })).queryByRole('separator')).toBeNull();

      await user.clear(search);
      await user.type(search, 'UNK');
      await user.click(option('unknown / patient unsure'));
      expect(screen.queryByRole('listbox', { name: 'Reactions' })).not.toBeInTheDocument();
      expect(reactionBlank()).toHaveTextContent(/^unknown$/);
    });

    it('typing highlights the first row; the arrow keys move the highlight; Enter picks it and closes the list', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy([])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });
      const enterIn = async (keys: string): Promise<void> => {
        await user.click(reactionBlank());
        await user.type(screen.getByRole('combobox', { name: 'Reaction' }), keys);
        expect(screen.queryByRole('listbox', { name: 'Reactions' })).not.toBeInTheDocument();
      };

      await enterIn('Hives{Enter}');
      expect(mockSaveMutate).toHaveBeenLastCalledWith(
        { allergies: [expect.objectContaining({ reactions: ['hives'] })] },
        expect.any(Object)
      );
      expect(reactionBlank()).toHaveTextContent(/^hives$/);

      await enterIn('sw{ArrowDown}{Enter}');
      expect(reactionBlank()).toHaveTextContent(/^hives and swelling \(angioedema\)$/);

      await enterIn('sw{ArrowUp}{Enter}');
      expect(reactionBlank()).toHaveTextContent(/^hives, swelling \(angioedema\) and sw$/);

      await enterIn('hiv{Enter}');
      await enterIn('Swollen eyes{Enter}');
      expect(reactionBlank()).toHaveTextContent(/^hives, swelling \(angioedema\), sw and Swollen eyes$/);
    });

    it('clicking keeps the list open to pick several', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy([])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      await user.click(option('hives'));
      await user.click(option('rash'));
      expect(screen.getByRole('listbox', { name: 'Reactions' })).toBeInTheDocument();
      await user.click(document.body);
      expect(mockSaveMutate).toHaveBeenCalledWith(
        { allergies: [expect.objectContaining({ reactions: ['hives', 'rash'] })] },
        expect.any(Object)
      );
    });

    it('typing "unknown" offers only "unknown / patient unsure", not "Add “unknown”"', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy([])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      const search = screen.getByRole('combobox', { name: 'Reaction' });
      await user.type(search, 'Unknown');
      expect(option('unknown / patient unsure')).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'Add “Unknown”' })).not.toBeInTheDocument();
      expect(within(screen.getByRole('listbox', { name: 'Reactions' })).queryByRole('separator')).toBeNull();

      await user.type(search, '{Enter}');
      expect(reactionBlank()).toHaveTextContent(/^unknown$/);
    });

    it('the note box saves the reactions the allergy has now, not those from when the switch last changed', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy([], false)] };
      const { rerender } = render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      mockChartData = { allergies: [savedAllergy(['rash'], false)] };
      rerender(<KnownAllergiesProviderColumn />);
      await user.type(screen.getByLabelText('Notes for inactive allergy'), 'x');

      await waitFor(
        () =>
          expect(mockSaveMutate).toHaveBeenCalledWith(
            { allergies: [expect.objectContaining({ note: 'x', reactions: ['rash'] })] },
            expect.any(Object)
          ),
        { timeout: 3_000 }
      );
    });

    it('a note typed while the reaction list is open is saved with the reactions, in one request', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [{ ...savedAllergy(['rash'], false), note: 'old' }] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      await user.click(option('hives'));
      fireEvent.change(screen.getByLabelText('Notes for inactive allergy'), { target: { value: 'new note' } });

      await waitFor(() =>
        expect(mockSaveMutate).toHaveBeenCalledWith(
          { allergies: [expect.objectContaining({ note: 'new note', reactions: ['hives', 'rash'] })] },
          expect.any(Object)
        )
      );
      await act(() => new Promise((resolve) => setTimeout(resolve, 1_700)));
      expect(mockSaveMutate).toHaveBeenCalledTimes(1);
    });

    it('a note carried by a failed reaction save is saved again on its own', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [{ ...savedAllergy(['rash'], false), note: 'old' }] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      await user.click(option('hives'));
      fireEvent.change(screen.getByLabelText('Notes for inactive allergy'), { target: { value: 'new note' } });
      await waitFor(() => expect(mockSaveMutate).toHaveBeenCalledTimes(1));
      act(() => mockSaveMutate.mock.calls[0][1].onError());

      await waitFor(() => expect(mockSaveMutate).toHaveBeenCalledTimes(2), { timeout: 3_000 });
      expect(mockSaveMutate.mock.calls[1][0]).toEqual({
        allergies: [expect.objectContaining({ note: 'new note' })],
      });
    });

    it('the status chip keeps the reactions', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy(['rash'])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(screen.getByRole('button', { name: 'Current' }));
      expect(mockSaveMutate).toHaveBeenCalledWith(
        { allergies: [expect.objectContaining({ current: false, reactions: ['rash'] })] },
        expect.any(Object)
      );
    });

    it('the status chip pressed while the reaction list is open saves both in one request', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy(['rash'])] };
      mockChartDataSetState.mockImplementationOnce((updater) => {
        mockChartData = updater({ chartData: mockChartData }).chartData;
      });
      const { rerender } = render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      await user.click(option('hives'));
      act(() => screen.getByRole('button', { name: 'Current' }).click());
      rerender(<KnownAllergiesProviderColumn />);
      await user.click(document.body);

      expect(mockSaveMutate).toHaveBeenCalledTimes(1);
      expect(mockSaveMutate).toHaveBeenCalledWith(
        { allergies: [expect.objectContaining({ current: false, reactions: ['hives', 'rash'] })] },
        expect.any(Object)
      );
    });

    it('ArrowUp from an empty search highlights "unknown", announces it and scrolls it into view', async () => {
      const scrollIntoView = vi.fn();
      const original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = scrollIntoView;
      try {
        const user = userEvent.setup();
        mockChartData = { allergies: [savedAllergy([])] };
        render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

        await user.click(reactionBlank());
        const search = screen.getByRole('combobox', { name: 'Reaction' });
        await user.keyboard('{ArrowUp}');

        const unknown = option('unknown / patient unsure');
        expect(search).toHaveAttribute('aria-controls', screen.getByRole('listbox', { name: 'Reactions' }).id);
        expect(search).toHaveAttribute('aria-activedescendant', unknown.id);
        expect(scrollIntoView.mock.contexts.at(-1)).toBe(unknown);
      } finally {
        Element.prototype.scrollIntoView = original;
      }
    });

    it('a typed reaction stops at 200 characters, the most the server takes', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy([])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      const search = screen.getByRole('combobox', { name: 'Reaction' });
      await user.click(search);
      await user.paste('x'.repeat(250));

      expect(search).toHaveValue('x'.repeat(200));
    });

    it('in the grey box, Add pressed while the reaction list is still open saves the picked reactions', async () => {
      const user = userEvent.setup();
      mockQuickPicks = [{ id: 'qp1', name: 'Latex', allergyId: 42 }];
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(agentBlank());
      await user.click(screen.getByRole('option', { name: 'Latex' }));
      await user.click(greyBoxReactionBlank());
      await user.click(await screen.findByRole('option', { name: 'hives' }));
      act(() => addButton().click());

      expect(mockChartDataArrayValueOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Latex', reactions: ['hives'] })
      );
    });

    it('in the grey box, Add saves the reactions with the allergy', async () => {
      const user = userEvent.setup();
      mockQuickPicks = [{ id: 'qp1', name: 'Latex', allergyId: 42 }];
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(agentBlank());
      await user.click(screen.getByRole('option', { name: 'Latex' }));
      await user.click(greyBoxReactionBlank());
      await waitFor(() => expect(screen.getByRole('combobox', { name: 'Reaction' })).toHaveFocus());
      await user.click(await screen.findByRole('option', { name: 'hives' }));
      await user.click(addButton());

      expect(mockChartDataArrayValueOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Latex', reactions: ['hives'] })
      );
    });

    it("the search bar's Add Allergy saves its pick and keeps the grey box's half-filled sentence", async () => {
      const user = userEvent.setup();
      mockQuickPicks = [
        { id: 'qp1', name: 'Latex', allergyId: 42 },
        { id: 'qp2', name: 'Peanut', allergyId: 43 },
      ];
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(agentBlank());
      await user.click(screen.getByRole('option', { name: 'Latex' }));
      await user.click(greyBoxReactionBlank());
      await user.click(await screen.findByRole('option', { name: 'hives' }));
      await user.click(document.body);

      const peanut = useCommandPaletteStore
        .getState()
        .sources['allergy-quick-picks'].items.find((item) => item.label === 'Peanut');
      await act(async () => peanut?.onSelect());

      expect(mockChartDataArrayValueOnSubmit).toHaveBeenCalledWith(expect.objectContaining({ name: 'Peanut' }));
      expect(agentBlank()).toHaveTextContent('Latex');
      expect(screen.getAllByTestId(dataTestIds.allergies.knownAllergiesReactionBlank).at(-1)).toHaveTextContent(
        'hives'
      );
    });

    it('disables the reaction blank while a typed note waits to save', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy(['rash'], false)] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.type(screen.getByLabelText('Notes for inactive allergy'), 'x');

      expect(reactionBlank()).toHaveAttribute('aria-disabled', 'true');
      expect(reactionBlank().closest('[aria-label="Saving…"]')).not.toBeNull();
    });

    it('a saved reaction change syncs the patient to eRx, as adding or switching an allergy does', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy([])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      await user.click(option('rash'));
      await user.click(document.body);
      expect(mockTriggerSync).not.toHaveBeenCalled();
      act(() => mockSaveMutate.mock.calls[0][1].onSuccess({ chartData: { allergies: [savedAllergy(['rash'])] } }));

      expect(mockTriggerSync).toHaveBeenCalledTimes(1);
    });

    it('a failed reaction save puts back only the reactions, keeping a note saved meanwhile', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy(['hives'], false)] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      await user.click(option('rash'));
      await user.click(document.body);
      act(() => mockSaveMutate.mock.calls[0][1].onError());

      expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
        'An error has occurred while updating allergy reactions. Please try again.',
        { variant: 'error' }
      );
      const rollback = mockChartDataSetState.mock.calls.at(-1)![0];
      const next = rollback({
        chartData: {
          patientId: 'p',
          allergies: [{ ...savedAllergy(['hives', 'rash'], false), note: 'saved meanwhile' }],
        },
      });
      expect(next.chartData.allergies[0]).toEqual(
        expect.objectContaining({ note: 'saved meanwhile', reactions: ['hives'] })
      );
    });

    it('disables the reaction blank while its allergy saves, with the "Saving…" hover', () => {
      vi.mocked(useSaveChartData).mockReturnValue({ mutate: mockSaveMutate, isPending: true } as any);
      mockChartData = { allergies: [savedAllergy(['rash'])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      expect(reactionBlank()).toHaveAttribute('aria-disabled', 'true');
      expect(reactionBlank().closest('[aria-label="Saving…"]')).not.toBeNull();
    });

    it('read-only shows the reactions in parentheses, "(reaction unknown)", or the name only', () => {
      mockReadOnly = true;
      mockChartData = {
        allergies: [
          savedAllergy(['itching', 'hives']),
          { ...savedAllergy(['unknown / patient unsure'], false), resourceId: 'b', note: 'old' },
          { ...savedAllergy(undefined), resourceId: 'c', name: 'Tree Nuts' },
        ],
      };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      const items = screen.getAllByTestId(dataTestIds.allergies.knownAllergiesListItem).map((item) => item.textContent);
      expect(items).toEqual(
        expect.arrayContaining([
          'Aspirin (hives, itching) | Current',
          'Aspirin (reaction unknown) | Inactive | Note: old',
          'Tree Nuts | Current',
        ])
      );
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
      expect(greyBoxReactionBlank()).toHaveAttribute('aria-disabled', 'true');
      expect(screen.getAllByLabelText('Saving…')).toHaveLength(3);
    });

    it('shows the "Loading…" hover, not "Saving…", while the allergies first load', () => {
      mockIsChartDataLoading = true;
      mockChartDataArrayValueIsLoadingThunk = () => true;

      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      expect(agentBlank()).toHaveAttribute('aria-disabled', 'true');
      expect(addButton()).toBeDisabled();
      expect(greyBoxReactionBlank()).toHaveAttribute('aria-disabled', 'true');
      expect(screen.getAllByLabelText('Loading…')).toHaveLength(3);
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
