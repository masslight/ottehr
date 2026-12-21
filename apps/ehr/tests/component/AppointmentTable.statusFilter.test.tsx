import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DateTime } from 'luxon';
import { dataTestIds } from 'src/constants/data-test-ids';
import { VisitStatusLabel } from 'utils/lib/types/api/appointment.types';
import { InPersonAppointmentInformation } from 'utils/lib/types/data/appointments/appointments.types';
import { OrdersForTrackingBoardTable } from 'utils/lib/types/data/orders/types';
import { describe, expect, it, vi } from 'vitest';

vi.mock('src/components/AppointmentTableRow', () => ({
  default: ({ appointment }: { appointment: InPersonAppointmentInformation }) => (
    <tr data-testid="visit-row">
      <td>{appointment.id}</td>
    </tr>
  ),
}));
vi.mock('src/features/visits/shared/hooks/useGetEmployees', () => ({
  useGetEmployees: () => ({ data: undefined, isLoading: false }),
}));

import AppointmentTable from '../../src/components/AppointmentTable';
import { ApptTab } from '../../src/components/AppointmentTabs';

const visit = (id: string, status: VisitStatusLabel): InPersonAppointmentInformation =>
  ({ id, status, encounterId: `encounter-${id}` }) as InPersonAppointmentInformation;

const noOrders = {
  inHouseLabOrdersByAppointmentId: {},
  externalLabOrdersByAppointmentId: {},
  nursingOrdersByAppointmentId: {},
  inHouseMedicationsByEncounterId: {},
  radiologyOrdersByAppointmentId: {},
  erxOrdersByEncounterId: {},
  proceduresByEncounterId: {},
  immunizationOrdersByEncounterId: {},
  dmeOrdersByEncounterId: {},
} as unknown as OrdersForTrackingBoardTable;

const discharged = [visit('signed-1', 'completed'), visit('signed-2', 'completed'), visit('unsigned-1', 'discharged')];

const tableFor = (appointments: InPersonAppointmentInformation[], tab = ApptTab.completed): JSX.Element => (
  <AppointmentTable
    appointments={appointments}
    tab={tab}
    now={DateTime.now()}
    updateAppointments={vi.fn()}
    setEditingComment={vi.fn()}
    orders={noOrders}
  />
);

const renderTable = (appointments: InPersonAppointmentInformation[], tab = ApptTab.completed): void => {
  render(tableFor(appointments, tab));
};

const shownVisits = (): string[] => screen.queryAllByTestId('visit-row').map((row) => row.textContent ?? '');
const chip = (status: string): HTMLElement => screen.getByTestId(dataTestIds.dashboard.statusFilterChip(status));

describe('AppointmentTable status filter', () => {
  it('shows every visit and no reset button until a status is picked', () => {
    renderTable(discharged);

    expect(shownVisits()).toEqual(['signed-1', 'signed-2', 'unsigned-1']);
    expect(chip('completed')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId(dataTestIds.dashboard.statusFilterReset)).toBeNull();
  });

  it('narrows the table to the picked status, keeping every count on the chips', async () => {
    const user = userEvent.setup();
    renderTable(discharged);

    await user.click(chip('discharged'));

    expect(shownVisits()).toEqual(['unsigned-1']);
    expect(chip('discharged')).toHaveAttribute('aria-pressed', 'true');
    expect(chip('completed')).toHaveAttribute('aria-pressed', 'false');
    expect(chip('completed')).toHaveTextContent('completed - 2');
    expect(screen.getByTestId(dataTestIds.dashboard.statusFilterReset)).toBeInTheDocument();
  });

  it('adds a greyed-out status to the filter when it is clicked, and drops a picked one on a second click', async () => {
    const user = userEvent.setup();
    renderTable(discharged);

    await user.click(chip('discharged'));
    await user.click(chip('completed'));
    expect(shownVisits()).toEqual(['signed-1', 'signed-2', 'unsigned-1']);
    expect(chip('completed')).toHaveAttribute('aria-pressed', 'true');

    await user.click(chip('discharged'));
    expect(shownVisits()).toEqual(['signed-1', 'signed-2']);
  });

  it('shows every visit again from the reset button', async () => {
    const user = userEvent.setup();
    renderTable(discharged);

    await user.click(chip('completed'));
    await user.click(screen.getByTestId(dataTestIds.dashboard.statusFilterReset));

    expect(shownVisits()).toEqual(['signed-1', 'signed-2', 'unsigned-1']);
    expect(chip('completed')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId(dataTestIds.dashboard.statusFilterReset)).toBeNull();
  });

  it('counts only the shown visits in the Waiting Room and Exam Rooms on the Active tab', async () => {
    const user = userEvent.setup();
    renderTable(
      [visit('waiting-1', 'arrived'), visit('waiting-2', 'ready'), visit('exam-1', 'provider')],
      ApptTab['in-office']
    );

    await user.click(chip('ready'));

    expect(shownVisits()).toEqual(['waiting-2']);
    expect(screen.getByText('Waiting Room (1)')).toBeInTheDocument();
    expect(screen.getByText('Exam Rooms (0)')).toBeInTheDocument();
  });

  it('drops a status from the filter once no visit has it, so it does not come back when a visit reaches it again', async () => {
    const user = userEvent.setup();
    const visits = [visit('a', 'intake'), visit('b', 'provider')];
    const { rerender } = render(tableFor(visits, ApptTab['in-office']));

    await user.click(chip('intake'));
    expect(shownVisits()).toEqual(['a']);

    rerender(tableFor([visit('a', 'provider'), visit('b', 'provider')], ApptTab['in-office']));

    expect(shownVisits()).toEqual(['a', 'b']);
    expect(screen.queryByTestId(dataTestIds.dashboard.statusFilterReset)).toBeNull();
    expect(within(chip('provider')).getByText('provider - 2')).toBeInTheDocument();

    rerender(tableFor([visit('a', 'provider'), visit('b', 'provider'), visit('c', 'intake')], ApptTab['in-office']));

    expect(shownVisits()).toEqual(['a', 'b', 'c']);
    expect(chip('intake')).toHaveAttribute('aria-pressed', 'false');
  });
});
