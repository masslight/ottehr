import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockSaveChartData = vi.fn();
const mockAddAllergy = vi.fn();
const mockEnqueueSnackbar = vi.fn();
const mockSearchAllergens = vi.fn(async () => [{ id: 777, name: 'Penicillin G' }]);

vi.mock('src/hooks/useAppClients', () => ({
  useApiClients: () => ({
    oystehr: { erx: { searchAllergens: mockSearchAllergens } },
  }),
}));
vi.mock('src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useSaveChartData: () => ({ mutateAsync: mockSaveChartData }),
}));
vi.mock('src/features/visits/shared/hooks/useChartData', () => ({
  useChartData: () => ({ chartDataSetState: vi.fn() }),
}));
vi.mock('src/features/visits/shared/hooks/useChartDataArrayValue', () => ({
  useChartDataArrayValue: (key: string) => ({ onSubmit: key === 'allergies' ? mockAddAllergy : vi.fn() }),
}));
vi.mock('notistack', () => ({
  enqueueSnackbar: (...args: unknown[]) => mockEnqueueSnackbar(...args),
}));

import AiSuggestion from '../../src/features/visits/in-person/components/AiSuggestion';

const chartData = {
  allergies: [{ resourceId: 'al-1', name: 'Penicillins', id: '777', current: true, reactions: [] }],
} as any;

const content = [
  {
    field: 'ai-allergies',
    value: 'Penicillin gave her hives.',
    resourceId: 'obs-1',
    items: [
      { display: 'Penicillin', searchTerms: ['penicillin'], reactions: ['hives'] },
      { display: 'latex', searchTerms: ['latex'] },
    ],
  },
] as any;

describe('Oystehr AI allergy suggestion', () => {
  beforeEach(() => vi.clearAllMocks());

  const addPenicillin = async (): Promise<void> => {
    const user = userEvent.setup();
    render(<AiSuggestion title="Allergies" chartData={chartData} content={content} hideHeader />);
    // The suggestions re-render once the search results are preloaded; click after that.
    await waitFor(() => expect(mockSearchAllergens).toHaveBeenCalled());
    await act(async () => undefined);
    await user.click(screen.getByText('Penicillin'));
    await user.click(await screen.findByRole('button', { name: 'Penicillin G — hives' }));
  };

  it('shows the reactions each match adds, in list order, and the name only when there are none', async () => {
    const user = userEvent.setup();
    const twoReactions = [
      {
        ...content[0],
        value: 'Penicillin gave her itching and hives. Also latex.',
        items: [{ ...content[0].items[0], reactions: ['itching', 'hives'] }, content[0].items[1]],
      },
    ];
    render(<AiSuggestion title="Allergies" chartData={chartData} content={twoReactions} hideHeader />);
    await waitFor(() => expect(mockSearchAllergens).toHaveBeenCalledTimes(2));
    await act(async () => undefined);

    await user.click(screen.getByText('Penicillin'));
    expect(await screen.findByRole('button', { name: 'Penicillin G — hives, itching' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByText(/Matches for/)).not.toBeInTheDocument());

    await user.click(screen.getByText('latex'));
    expect(await screen.findByRole('button', { name: 'Penicillin G' })).toBeInTheDocument();
  });

  it('adds its reactions to the current allergy with the same allergen id, whatever its name', async () => {
    mockSaveChartData.mockResolvedValue({ chartData: { allergies: [] } });
    await addPenicillin();

    await waitFor(() =>
      expect(mockSaveChartData).toHaveBeenCalledWith(
        { allergies: [expect.objectContaining({ resourceId: 'al-1', reactions: ['hives'] })] },
        expect.anything()
      )
    );
    expect(mockAddAllergy).not.toHaveBeenCalled();
  });

  it('tells staff when adding the reactions fails', async () => {
    mockSaveChartData.mockImplementation(async (_data, options) => {
      const error = new Error('save failed');
      options?.onError?.(error);
      throw error;
    });
    await addPenicillin();

    await waitFor(() =>
      expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
        'An error has occurred while updating allergy reactions. Please try again.',
        { variant: 'error' }
      )
    );
  });
});
