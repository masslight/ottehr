import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactNode } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ============================================================================
// MOCKS
// ============================================================================

// src/helpers reaches the API module through the appointment table; nothing here calls it.
vi.mock('src/api/api', () => ({}));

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

  // The grey box's sentence comes after the saved allergies.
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
      expect(item).toHaveTextContent(/^Banana — reaction: reaction\u2060?\./);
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
      expect(screen.queryByRole('listbox', { name: 'Reactions' })).not.toBeInTheDocument();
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

    it(
      'the last search result adds the typed text as "Other (…)"; the reaction list stays closed',
      { timeout: 30_000 },
      async () => {
        const user = userEvent.setup();
        render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

        await searchAndPick(user, 'Bana', 'Add “Bana”');
        expect(agentBlank()).toHaveTextContent('Other (Bana)');
        expect(screen.queryByRole('listbox', { name: 'Reactions' })).not.toBeInTheDocument();

        await user.click(addButton());
        expect(mockChartDataArrayValueOnSubmit).toHaveBeenCalledWith(expect.objectContaining({ name: 'Other (Bana)' }));
      }
    );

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
      // The grey box's blank is empty.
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
        'runny nose / sneezing',
        'shortness of breath / wheezing',
        'swelling',
        'swelling (angioedema)',
        'upset stomach',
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

    it('typing narrows the list and "Use …" adds a typed reaction, kept as typed', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy([])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      const search = screen.getByRole('combobox', { name: 'Reaction' });
      await user.type(search, 'hiv');
      expect(option('hives')).toBeInTheDocument();
      expect(option('Use “hiv”')).toBeInTheDocument();

      await user.clear(search);
      await user.type(search, 'Hives');
      expect(screen.queryByRole('option', { name: /^Use/ })).not.toBeInTheDocument();

      await user.clear(search);
      await user.type(search, 'Swollen Lips');
      await user.click(option('Use “Swollen Lips”'));
      expect(search).toHaveValue('');
      expect(option('Swollen Lips')).toHaveAttribute('aria-selected', 'true');

      await user.click(document.body);
      expect(mockSaveMutate).toHaveBeenCalledWith(
        { allergies: [expect.objectContaining({ reactions: ['Swollen Lips'] })] },
        expect.any(Object)
      );
    });

    it('search words find their list item, and are not offered as a typed reaction', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy([])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      const search = screen.getByRole('combobox', { name: 'Reaction' });
      const rows = (): (string | null)[] =>
        within(screen.getByRole('listbox', { name: 'Reactions' }))
          .getAllByRole('option')
          .map((row) => row.textContent);

      await user.type(search, 'Urticaria');
      expect(rows()).toEqual(['hives']);

      await user.clear(search);
      await user.type(search, 'sob');
      expect(rows()).toEqual(['shortness of breath / wheezing']);

      // A whole search word counts as an exact match: no "Use …".
      await user.clear(search);
      await user.type(search, 'swollen');
      expect(rows()).toEqual(['swelling']);

      await user.clear(search);
      await user.type(search, 'throat');
      expect(rows()).toEqual(['swelling (angioedema)', 'Use “throat”']);

      await user.clear(search);
      await user.type(search, 'GI upset');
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

      // "sw" lists swelling, swelling (angioedema) and "Use “sw”": ↓ moves to the second.
      await enterIn('sw{ArrowDown}{Enter}');
      expect(reactionBlank()).toHaveTextContent(/^hives and swelling \(angioedema\)$/);

      // ↑ from the first row wraps to the last: "Use “sw”".
      await enterIn('sw{ArrowUp}{Enter}');
      expect(reactionBlank()).toHaveTextContent(/^hives, swelling \(angioedema\) and sw$/);

      // Already picked: Enter keeps it picked. No listed match: Enter adds the typed reaction.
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

    it('typing "unknown" offers only "unknown / patient unsure", not "Use “unknown”"', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy([])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      await user.click(reactionBlank());
      const search = screen.getByRole('combobox', { name: 'Reaction' });
      await user.type(search, 'Unknown');
      expect(option('unknown / patient unsure')).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'Use “Unknown”' })).not.toBeInTheDocument();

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

    it('the status chip says Current or Inactive, with "Mark inactive" / "Mark current" on hover, and a click switches it', async () => {
      const user = userEvent.setup();
      mockChartData = { allergies: [savedAllergy(['rash'], false)] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      const chip = screen.getByRole('button', { name: 'Inactive' });
      expect(chip.closest('[aria-label="Mark current"]')).not.toBeNull();
      await user.click(chip);
      expect(mockSaveMutate).toHaveBeenCalledWith(
        { allergies: [expect.objectContaining({ current: true })] },
        expect.any(Object)
      );

      mockChartData = { allergies: [savedAllergy(['rash'])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });
      expect(screen.getByRole('button', { name: 'Current' }).closest('[aria-label="Mark inactive"]')).not.toBeNull();
    });

    it('disables the status chip while its allergy saves, with the "Saving…" hover', () => {
      vi.mocked(useSaveChartData).mockReturnValue({ mutate: mockSaveMutate, isPending: true } as any);
      mockChartData = { allergies: [savedAllergy(['rash'])] };
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      const chip = screen.getByRole('button', { name: 'Current' });
      expect(chip).toHaveAttribute('aria-disabled', 'true');
      expect(chip.closest('[aria-label="Saving…"]')).not.toBeNull();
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
      // The agent/substance blank, the reaction blank and Add.
      expect(screen.getAllByLabelText('Saving…')).toHaveLength(3);
    });

    it('shows the "Loading…" hover, not "Saving…", while the allergies first load', () => {
      // On page entry the visit note and the history section load together, so both flags are true.
      mockIsChartDataLoading = true;
      mockChartDataArrayValueIsLoadingThunk = () => true;

      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      expect(agentBlank()).toHaveAttribute('aria-disabled', 'true');
      expect(addButton()).toBeDisabled();
      expect(screen.getAllByLabelText('Loading…')).toHaveLength(3);
      expect(screen.queryByLabelText('Saving…')).toBeNull();
    });

    it('enables the blank when not loading', () => {
      render(<KnownAllergiesProviderColumn />, { wrapper: createWrapper() });

      expect(agentBlank()).not.toHaveAttribute('aria-disabled');
    });
  });
});
