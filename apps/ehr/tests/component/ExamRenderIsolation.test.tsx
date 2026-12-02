import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import type { ExamItemConfig } from 'config-types/config/examination';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeferredMutation, DeferredCall, settle } from './helpers/deferred-chart-data-mutations';

// Typing lag on the Exam screen came from every exam control re-rendering on each keystroke in a
// provider comment, and again on each of its saves. These tests count those re-renders.

const saveCalls: DeferredCall[] = [];
const deleteCalls: DeferredCall[] = [];

const saveChartData = createDeferredMutation(saveCalls);
const deleteChartData = createDeferredMutation(deleteCalls);

vi.mock('src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useSaveChartData: () => ({ mutateAsync: saveChartData, isPending: false }),
  useDeleteChartData: () => ({ mutateAsync: deleteChartData, isPending: false }),
  // As before the appointment loads: no appointment yet, and an empty encounter.
  useAppointmentData: () => ({ appointment: undefined, encounter: {} }),
}));

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));

const checkboxRenders = vi.hoisted(() => ({ count: 0 }));

vi.mock('src/features/visits/shared/components/exam-tab/StatelessExamCheckbox', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('src/features/visits/shared/components/exam-tab/StatelessExamCheckbox')>();
  return {
    StatelessExamCheckbox: (props: Parameters<typeof actual.StatelessExamCheckbox>[0]) => {
      checkboxRenders.count++;
      return <actual.StatelessExamCheckbox {...props} />;
    },
  };
});

import { ExamTable } from '../../src/features/visits/shared/components/exam-tab/ExamTable';
import { useExamConfigState } from '../../src/features/visits/shared/components/exam-tab/useExamConfigState';
import { useExamObservationsStore } from '../../src/features/visits/shared/stores/appointment/exam-observations.store';
import { resetPendingObservationFields } from '../../src/features/visits/shared/stores/appointment/pending-observation-fields.store';

const checkbox = (label: string): ExamItemConfig[string]['components']['normal'][string] => ({
  type: 'checkbox',
  label,
  defaultValue: false,
});

// Two sections, so "Select all" checkboxes are on screen too and a comment has neighbours in other rows.
const EXAM_CONFIG: ExamItemConfig = {
  general: {
    label: 'General',
    components: {
      normal: { alert: checkbox('Alert'), active: checkbox('Active') },
      abnormal: { lethargic: checkbox('Lethargic') },
      comment: { 'general-comment': { type: 'text', label: 'Comment' } },
    },
  },
  head: {
    label: 'Head',
    components: {
      normal: { normocephaly: checkbox('Normocephaly') },
      abnormal: {},
      comment: { 'head-comment': { type: 'text', label: 'Comment' } },
    },
  },
};

const commentBox = (field: string): HTMLElement =>
  within(screen.getByTestId(`exam-component-text-${field}`)).getByRole('textbox');

const typeInto = (box: HTMLElement, text: string): void => {
  for (let i = 1; i <= text.length; i++) {
    fireEvent.change(box, { target: { value: text.slice(0, i) } });
  }
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  saveCalls.length = 0;
  deleteCalls.length = 0;
  useExamObservationsStore.setState({}, true);
  resetPendingObservationFields();
  checkboxRenders.count = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Typing an exam provider comment', () => {
  it('re-renders no exam checkbox on any keystroke, the first included', () => {
    render(<ExamTable examConfig={EXAM_CONFIG} />);
    const box = commentBox('general-comment');
    expect(checkboxRenders.count).toBeGreaterThan(0);
    checkboxRenders.count = 0;

    typeInto(box, 'Well appearing');

    expect(box).toHaveValue('Well appearing');
    expect(checkboxRenders.count).toBe(0);
  });

  it('re-renders no exam checkbox when the comment is saved, nor when the save lands', async () => {
    render(<ExamTable examConfig={EXAM_CONFIG} />);
    const box = commentBox('general-comment');
    checkboxRenders.count = 0;

    typeInto(box, 'Well appearing');
    act(() => vi.advanceTimersByTime(700));
    expect(saveCalls).toHaveLength(1);
    await settle(saveCalls[0], {
      chartData: { examObservations: [{ field: 'general-comment', note: 'Well appearing', resourceId: 'obs-1' }] },
    });

    expect(useExamObservationsStore.getState()['general-comment']).toEqual(
      expect.objectContaining({ note: 'Well appearing', resourceId: 'obs-1' })
    );
    expect(box).toHaveValue('Well appearing');
    expect(checkboxRenders.count).toBe(0);
  });

  it('still re-renders the checkboxes whose own field changes', () => {
    render(<ExamTable examConfig={EXAM_CONFIG} />);
    checkboxRenders.count = 0;

    act(() => useExamObservationsStore.setState({ alert: { field: 'alert', value: true, resourceId: 'obs-alert' } }));

    // "Alert" and the General "Select all" that counts it; Active, Lethargic and the Head row are untouched.
    expect(checkboxRenders.count).toBe(2);
    expect(screen.getByRole('checkbox', { name: 'Alert' })).toBeChecked();
  });
});

describe('useExamConfigState', () => {
  const config = EXAM_CONFIG;

  it('does not re-render the exam screen when a field the config knows is saved', () => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return useExamConfigState(config);
    });
    const rendersBefore = renders;

    act(() => useExamObservationsStore.setState({ alert: { field: 'alert', value: true, resourceId: 'obs-alert' } }));
    act(() =>
      useExamObservationsStore.setState({
        'general-comment': { field: 'general-comment', value: false, note: 'Well', resourceId: 'obs-1' },
      })
    );

    expect(renders).toBe(rendersBefore);
    expect(result.current.displayExamMigrationWarning).toBe(false);
  });

  it('reports a set field the config does not know', () => {
    const { result } = renderHook(() => useExamConfigState(config));

    act(() =>
      useExamObservationsStore.setState({
        'retired-finding': { field: 'retired-finding', value: true, resourceId: 'r' },
      })
    );

    expect(result.current.unmatchedExamFields).toEqual(['retired-finding']);
    expect(result.current.displayExamMigrationWarning).toBe(true);
  });
});
