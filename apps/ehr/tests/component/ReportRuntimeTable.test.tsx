import { fireEvent, render, screen, within } from '@testing-library/react';
import { MAX_EXPORT_CSV_LENGTH } from 'utils/lib/types/adhoc/sandbox/limits';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Table } from '../../src/features/report-builder/runtime/components/Table';

const { sendFrameEventMock } = vi.hoisted(() => ({ sendFrameEventMock: vi.fn() }));

vi.mock('../../src/features/report-builder/runtime/messaging', () => ({ sendFrameEvent: sendFrameEventMock }));

const ROWS = [
  { patient: 'Cho', visits: 3 },
  { patient: 'Abara', visits: 12 },
  { patient: 'Baker', visits: 7 },
];

const patients = (): string[] =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0].textContent ?? '');

describe('report runtime Table', () => {
  beforeEach(() => sendFrameEventMock.mockReset());

  it('shows a column for each field, numbers on the right', () => {
    render(<Table rows={ROWS} title="Visits" />);

    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual(['patient', 'visits']);
    expect(screen.getByRole('table', { name: 'Visits' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'visits' })).toHaveClass('DataTable--alignRight');
  });

  it('sorts a numeric column by value', () => {
    render(<Table rows={ROWS} />);

    fireEvent.click(within(screen.getByRole('columnheader', { name: 'visits' })).getByRole('button'));

    // as text, "12" would sort before "3"
    expect(patients()).toEqual(['Cho', 'Baker', 'Abara']);
  });

  it('hands the rows to the app as CSV, in the order on screen', () => {
    render(<Table rows={ROWS} title="Visits by patient" />);
    fireEvent.click(within(screen.getByRole('columnheader', { name: 'patient' })).getByRole('button'));

    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));

    expect(sendFrameEventMock).toHaveBeenCalledWith({
      event: 'exportData',
      filename: 'Visits_by_patient.csv',
      csv: 'patient,visits\r\nAbara,12\r\nBaker,7\r\nCho,3',
    });
  });

  it('refuses an export the app would not accept', () => {
    const big = Array.from({ length: 200 }, (_, index) => ({ note: 'x'.repeat(MAX_EXPORT_CSV_LENGTH / 100), index }));
    render(<Table rows={big} />);

    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));

    expect(sendFrameEventMock).not.toHaveBeenCalled();
    expect(screen.getByText('This report is too large to export.')).toBeInTheDocument();
  });

  it('opens a row when the report asks for row clicks', () => {
    const onRowClick = vi.fn();
    render(<Table rows={ROWS} onRowClick={onRowClick} />);

    fireEvent.click(screen.getByText('Baker'));

    expect(onRowClick).toHaveBeenCalledWith(expect.objectContaining({ patient: 'Baker', visits: 7 }));
  });
});
