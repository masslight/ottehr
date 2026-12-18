import { act, render } from '@testing-library/react';
import { FC } from 'react';
import { MemoryRouter, NavigateFunction, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePendingQuickPick } from '../../src/hooks/usePendingQuickPick';
import { useCommandPaletteStore } from '../../src/state/command-palette.store';

const PICK = { category: 'allergies', itemId: 'allergy-1', appointmentId: 'appt-A', payload: { name: 'Peanut' } };
const apply = vi.fn();
let navigate: NavigateFunction;

const AllergiesPage: FC<{ category: string; ready?: boolean }> = ({ category, ready }) => {
  navigate = useNavigate();
  usePendingQuickPick(category, apply, ready);
  return null;
};

const openVisit = (appointmentId: string, props: { category: string; ready?: boolean }): void => {
  render(
    <MemoryRouter initialEntries={[`/in-person/${appointmentId}/page`]}>
      <Routes>
        <Route path="/in-person/:id/*" element={<AllergiesPage {...props} />} />
      </Routes>
    </MemoryRouter>
  );
};
const settle = (): void => act(() => void vi.advanceTimersByTime(1000));
const pending = (): unknown => useCommandPaletteStore.getState().pendingQuickPick;

describe('usePendingQuickPick', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    apply.mockClear();
    useCommandPaletteStore.setState({ pendingQuickPick: PICK });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('applies a pick once in the visit it was chosen in', () => {
    openVisit('appt-A', { category: 'allergies' });
    settle();

    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith(PICK.payload);
    expect(pending()).toBeNull();
  });

  it.each([true, false])('drops a pick chosen in another visit (page ready: %s)', (ready) => {
    openVisit('appt-B', { category: 'allergies', ready });
    settle();

    expect(apply).not.toHaveBeenCalled();
    expect(pending()).toBeNull();
  });

  it('drops a pick when the page switches to another visit before applying it', () => {
    openVisit('appt-A', { category: 'allergies' });
    act(() => navigate('/in-person/appt-B/page'));
    settle();

    expect(apply).not.toHaveBeenCalled();
    expect(pending()).toBeNull();
  });

  it('leaves a pick of another category for its own page', () => {
    openVisit('appt-A', { category: 'procedures' });
    settle();

    expect(apply).not.toHaveBeenCalled();
    expect(pending()).toEqual(PICK);
  });
});
