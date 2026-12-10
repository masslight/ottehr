import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { JournalNoteDialog } from '../../src/features/journal/components/JournalNoteDialog';

const { saveFreeFormEncounter, saveChartData } = vi.hoisted(() => ({
  saveFreeFormEncounter: vi.fn(),
  saveChartData: vi.fn(),
}));

vi.mock('src/api/api', () => ({ saveFreeFormEncounter, completeJournalTask: vi.fn() }));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {}, oystehr: {} }) }));
vi.mock('src/features/visits/shared/hooks/useOystehrAPIClient', () => ({
  useOystehrAPIClient: () => ({ saveChartData }),
}));
vi.mock('src/hooks/useEvolveUser', () => ({
  default: () => ({ userName: 'Ana Rivera', profile: 'Practitioner/p1' }),
}));

const patient = { patientId: 'pat-1', name: 'Ida Notied', phones: [] };

describe('JournalNoteDialog required note', () => {
  it.each([
    ['Free Form', { mode: 'free-form' as const, patient, markDoneTasks: [] }, saveFreeFormEncounter],
    [
      'Addendum',
      {
        mode: 'addendum' as const,
        patient,
        visit: { appointmentId: 'a1', encounterId: 'e1', start: new Date().toISOString() },
      },
      saveChartData,
    ],
  ])('%s: Save is enabled; an empty note turns the field red and saves nothing', async (title, target, saveFn) => {
    const onSaved = vi.fn();
    render(<JournalNoteDialog target={target as never} onClose={vi.fn()} onSaved={onSaved} />);

    const save = screen.getByRole('button', { name: 'Save' });
    const field = screen.getByRole('textbox', { name: title });
    expect(save).toBeEnabled();
    expect(field).toHaveAttribute('aria-invalid', 'false');

    await userEvent.type(field, '   ');
    await userEvent.click(save);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(saveFn).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();

    await userEvent.type(field, 'Called back');
    expect(field).toHaveAttribute('aria-invalid', 'false');
  });
});
