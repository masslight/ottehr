// The Screening page's external immunizations: the same lines as the order page, recorded with their own button,
// with the patient's immunization history above them.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ─── Mocks (must come before component imports) ─────────────────────────────

const { recordExternal, enqueueSnackbar, accessibility, historyProps } = vi.hoisted(() => ({
  recordExternal: vi.fn(),
  enqueueSnackbar: vi.fn(),
  accessibility: { isAppointmentReadOnly: false },
  historyProps: { current: undefined as any },
}));

vi.mock('notistack', () => ({ enqueueSnackbar }));

vi.mock('../../src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => accessibility,
}));

vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({ resources: { encounter: { id: 'enc-1' }, patient: { id: 'pat-1' } } }),
}));

vi.mock('../../src/features/immunization/components/OrderHistoryTable', () => ({
  OrderHistoryTable: (props: any) => {
    historyProps.current = props;
    return <div data-testid="history" />;
  },
}));

vi.mock('../../src/features/visits/in-person/hooks/useImmunization', () => ({
  useRecordExternalImmunization: () => ({ mutateAsync: recordExternal, isPending: false }),
}));

import { dataTestIds } from '../../src/constants/data-test-ids';
import { ScreeningExternalImmunizations } from '../../src/features/immunization/components/ScreeningExternalImmunizations';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const addButton = (): HTMLElement => screen.getByTestId(dataTestIds.screeningPage.addExternalImmunizationButton);
const recordButton = (): HTMLElement | null =>
  screen.queryByTestId(dataTestIds.screeningPage.recordExternalImmunizationsButton);
const externalLines = (): HTMLElement[] => screen.queryAllByTestId(dataTestIds.orderVaccinePage.externalLine);

const pickExternalVaccine = async (
  user: ReturnType<typeof userEvent.setup>,
  line: HTMLElement,
  name: string
): Promise<void> => {
  await user.click(within(line).getByTestId(dataTestIds.orderVaccinePage.externalVaccine));
  await user.type(screen.getByRole('combobox', { name: 'Immunization' }), name);
  await user.click(within(screen.getByRole('listbox', { name: 'Vaccines' })).getByRole('option', { name }));
};

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('ScreeningExternalImmunizations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    accessibility.isAppointmentReadOnly = false;
    historyProps.current = undefined;
    recordExternal.mockResolvedValue({});
  });

  it("shows the patient's immunization history, external doses deletable", () => {
    render(<ScreeningExternalImmunizations />);
    expect(screen.getByText('Immunization history')).toBeTruthy();
    expect(historyProps.current).toMatchObject({
      administeredOnly: true,
      immunizationInput: { patientId: 'pat-1' },
      canDeleteExternal: true,
    });
  });

  it('adds external lines; the Record button shows only with a line and counts them', async () => {
    const user = userEvent.setup();
    render(<ScreeningExternalImmunizations />);
    expect(recordButton()).toBeNull();

    await user.click(addButton());
    await user.click(addButton());
    expect(externalLines()).toHaveLength(2);
    expect(recordButton()?.textContent).toBe('Record 2 External');
  });

  it('records each line against the visit and clears the recorded lines', async () => {
    const user = userEvent.setup();
    render(<ScreeningExternalImmunizations />);
    await user.click(addButton());
    await pickExternalVaccine(user, externalLines()[0], 'MMR');

    await user.click(recordButton()!);

    await waitFor(() => expect(recordExternal).toHaveBeenCalledTimes(1));
    expect(recordExternal.mock.calls[0][0]).toMatchObject({ encounterId: 'enc-1', cvx: '03' });
    await waitFor(() => expect(externalLines()).toHaveLength(0));
    expect(recordButton()).toBeNull();
  });

  it('records nothing while a line has no immunization', async () => {
    const user = userEvent.setup();
    render(<ScreeningExternalImmunizations />);
    await user.click(addButton());

    await user.click(recordButton()!);

    expect(recordExternal).not.toHaveBeenCalled();
    expect(within(externalLines()[0]).getByRole('alert').textContent).toBe('Pick the immunization.');
  });

  it('after a failure part-way, keeps only the unsaved lines and says how many were recorded', async () => {
    const user = userEvent.setup();
    recordExternal.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('boom'));
    render(<ScreeningExternalImmunizations />);
    await user.click(addButton());
    await user.click(addButton());
    await pickExternalVaccine(user, externalLines()[0], 'MMR');
    await pickExternalVaccine(user, externalLines()[1], 'Tdap');

    await user.click(recordButton()!);

    await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalledTimes(1));
    expect(enqueueSnackbar.mock.calls[0][0]).toMatch(/^1 of 2 external immunizations recorded\./);
    expect(externalLines()).toHaveLength(1);
  });

  it('on a read-only visit, shows the history without delete and offers no add button', () => {
    accessibility.isAppointmentReadOnly = true;
    render(<ScreeningExternalImmunizations />);
    expect(historyProps.current).toMatchObject({ canDeleteExternal: false });
    expect(screen.queryByTestId(dataTestIds.screeningPage.addExternalImmunizationButton)).toBeNull();
  });
});
