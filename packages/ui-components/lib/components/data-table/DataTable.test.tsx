import { fireEvent, render, screen, within } from '@testing-library/react';
import { createRef, ReactElement, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DataTable } from './DataTable';
import { DataTableApi, DataTableColumn, DataTableProps } from './types';

interface Claim {
  id: string;
  patient: string;
  payer: string | null;
  billedCents: number;
}

const CLAIMS: Claim[] = [
  { id: 'c1', patient: 'Cho', payer: 'Aetna', billedCents: 12000 },
  { id: 'c2', patient: 'Abara', payer: 'Cigna', billedCents: 4500 },
  { id: 'c3', patient: 'Baker', payer: null, billedCents: 30000 },
  { id: 'c4', patient: 'Diaz', payer: 'Aetna', billedCents: 4500 },
];

const COLUMNS: DataTableColumn<Claim>[] = [
  { field: 'patient', headerName: 'Patient', flex: 1 },
  { field: 'payer', headerName: 'Payer', width: 140 },
  {
    field: 'billed',
    headerName: 'Billed',
    type: 'number',
    valueGetter: (_value, row) => row.billedCents / 100,
    valueFormatter: (value: number) => `$${value.toFixed(2)}`,
  },
];

const renderTable = (props: Partial<DataTableProps<Claim>> = {}): ReturnType<typeof render> =>
  render(<DataTable rows={CLAIMS} columns={COLUMNS} {...props} />);

// `hidden` also finds the rows while a toolbar panel is open over the table
const bodyRows = (): HTMLElement[] => screen.getAllByRole('row', { hidden: true }).slice(1);

// the text of one column, top to bottom
const column = (field: string): string[] =>
  bodyRows().map((row) => row.querySelector(`[data-field="${field}"]`)?.textContent ?? '');

const header = (name: string): HTMLElement => within(screen.getByRole('columnheader', { name })).getByRole('button');

describe('DataTable', () => {
  describe('cells', () => {
    it('shows a row property, a computed value and a formatted one', () => {
      renderTable();

      expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
        'Patient',
        'Payer',
        'Billed',
      ]);
      expect(
        within(bodyRows()[0])
          .getAllByRole('cell')
          .map((cell) => cell.textContent)
      ).toEqual(['Cho', 'Aetna', '$120.00']);
    });

    it('hands a custom cell the row, its value and its formatted value', () => {
      const renderCell = vi.fn(() => <b>custom</b>);
      renderTable({ columns: [{ ...COLUMNS[2], renderCell }] });

      expect(column('billed')).toEqual(['custom', 'custom', 'custom', 'custom']);
      expect(renderCell).toHaveBeenCalledWith({
        id: 'c1',
        field: 'billed',
        row: CLAIMS[0],
        value: 120,
        formattedValue: '$120.00',
      });
    });

    it('keeps the state inside a cell when the page hands over rebuilt columns', () => {
      const Counter = (): ReactElement => {
        const [count, setCount] = useState(0);
        return <button onClick={() => setCount(count + 1)}>clicked {count}</button>;
      };
      // a page that declares its columns inline makes new ones on every render
      const Page = (): ReactElement => (
        <DataTable rows={CLAIMS.slice(0, 1)} columns={[{ field: 'patient', renderCell: () => <Counter /> }]} />
      );
      const { rerender } = render(<Page />);

      fireEvent.click(screen.getByRole('button', { name: 'clicked 0' }));
      rerender(<Page />);

      expect(screen.getByRole('button', { name: 'clicked 1' })).toBeInTheDocument();
    });

    it('reads row ids through getRowId', () => {
      const onRowClick = vi.fn();
      renderTable({ getRowId: (row) => `claim-${row.id}`, onRowClick });

      fireEvent.click(bodyRows()[1]);

      expect(onRowClick.mock.calls[0][0]).toEqual({ id: 'claim-c2', row: CLAIMS[1] });
    });
  });

  describe('sorting', () => {
    it('cycles a column through ascending, descending and unsorted', () => {
      renderTable();

      fireEvent.click(header('Patient'));
      expect(column('patient')).toEqual(['Abara', 'Baker', 'Cho', 'Diaz']);
      expect(screen.getByRole('columnheader', { name: 'Patient' })).toHaveAttribute('aria-sort', 'ascending');

      fireEvent.click(header('Patient'));
      expect(column('patient')).toEqual(['Diaz', 'Cho', 'Baker', 'Abara']);

      fireEvent.click(header('Patient'));
      expect(column('patient')).toEqual(['Cho', 'Abara', 'Baker', 'Diaz']);
    });

    it('sorts from a click anywhere on the header, not only on its title', () => {
      renderTable();

      fireEvent.click(screen.getByRole('columnheader', { name: 'Patient' }));
      expect(column('patient')).toEqual(['Abara', 'Baker', 'Cho', 'Diaz']);

      fireEvent.click(screen.getByRole('columnheader', { name: 'Patient' }), { shiftKey: true });
      expect(column('patient')).toEqual(['Diaz', 'Cho', 'Baker', 'Abara']);
    });

    it('sorts once per click or key press on the title', () => {
      const onSortModelChange = vi.fn();
      renderTable({ onSortModelChange });

      fireEvent.click(header('Patient'));
      expect(onSortModelChange).toHaveBeenCalledTimes(1);
      expect(onSortModelChange).toHaveBeenLastCalledWith([{ field: 'patient', sort: 'asc' }]);

      fireEvent.keyDown(header('Patient'), { key: 'Enter' });
      expect(onSortModelChange).toHaveBeenCalledTimes(2);
      expect(onSortModelChange).toHaveBeenLastCalledWith([{ field: 'patient', sort: 'desc' }]);
    });

    it('does not sort when the resize handle or the column menu is clicked', () => {
      const onSortModelChange = vi.fn();
      renderTable({ columnMenu: true, onSortModelChange });
      const patient = screen.getByRole('columnheader', { name: 'Patient' });

      fireEvent.click(patient.querySelector('.DataTable-columnSeparator') as HTMLElement);
      fireEvent.click(screen.getByLabelText('Patient column menu'));

      expect(onSortModelChange).not.toHaveBeenCalled();
    });

    it('leaves a header that is not sortable alone', () => {
      const onSortModelChange = vi.fn();
      renderTable({ columns: [{ ...COLUMNS[0], sortable: false }], onSortModelChange });

      fireEvent.click(screen.getByRole('columnheader', { name: 'Patient' }));

      expect(onSortModelChange).not.toHaveBeenCalled();
    });

    it('sorts on the computed value, not on the text shown', () => {
      renderTable();

      fireEvent.click(header('Billed'));

      // as text, "$120.00" would come before "$45.00"
      expect(column('billed')).toEqual(['$45.00', '$45.00', '$120.00', '$300.00']);
    });

    it('puts empty values first when ascending', () => {
      renderTable();

      fireEvent.click(header('Payer'));

      expect(column('payer')).toEqual(['', 'Aetna', 'Aetna', 'Cigna']);
    });

    it('breaks ties with a second column when a modifier key is held', () => {
      renderTable();

      fireEvent.click(header('Billed'));
      fireEvent.click(header('Patient'), { shiftKey: true });
      fireEvent.click(header('Patient'), { shiftKey: true });

      // the two $45.00 claims, Abara and Diaz, are now in descending patient order
      expect(column('patient')).toEqual(['Diaz', 'Abara', 'Cho', 'Baker']);
    });

    it('keeps to one sorted column when sorting by several is disabled', () => {
      const onSortModelChange = vi.fn();
      renderTable({ disableMultipleColumnsSorting: true, onSortModelChange });

      fireEvent.click(header('Billed'));
      fireEvent.click(header('Patient'), { shiftKey: true });

      expect(onSortModelChange).toHaveBeenLastCalledWith([{ field: 'patient', sort: 'asc' }]);
    });

    it('uses a column’s own comparator', () => {
      const byLength: DataTableColumn<Claim> = {
        ...COLUMNS[0],
        sortComparator: (a: string, b: string) => a.length - b.length,
      };
      renderTable({ columns: [byLength] });

      fireEvent.click(header('Patient'));

      expect(column('patient')).toEqual(['Cho', 'Diaz', 'Abara', 'Baker']);
    });

    it('leaves the order to the server in server mode, and reports what was asked for', () => {
      const onSortModelChange = vi.fn();
      renderTable({ sortingMode: 'server', sortModel: [], onSortModelChange });

      fireEvent.click(header('Patient'));

      expect(onSortModelChange).toHaveBeenCalledWith([{ field: 'patient', sort: 'asc' }]);
      expect(column('patient')).toEqual(['Cho', 'Abara', 'Baker', 'Diaz']);
    });

    it('offers no sorting on a column that is not sortable', () => {
      renderTable({ columns: [{ ...COLUMNS[0], sortable: false }] });

      expect(within(screen.getByRole('columnheader', { name: 'Patient' })).queryByRole('button')).toBeNull();
    });
  });

  describe('pagination', () => {
    it('shows one page of rows and moves to the next', () => {
      renderTable({ pageSizeOptions: [2, 4], initialState: { pagination: { paginationModel: { pageSize: 2 } } } });

      expect(column('patient')).toEqual(['Cho', 'Abara']);
      expect(screen.getByText('1–2 of 4')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Go to next page' }));

      expect(column('patient')).toEqual(['Baker', 'Diaz']);
    });

    it('sorts across pages, not within the page on screen', () => {
      renderTable({ pageSizeOptions: [2], initialState: { pagination: { paginationModel: { pageSize: 2 } } } });

      fireEvent.click(header('Patient'));

      expect(column('patient')).toEqual(['Abara', 'Baker']);
    });

    it('treats the rows as the current page in server mode', () => {
      const onPaginationModelChange = vi.fn();
      renderTable({
        paginationMode: 'server',
        rowCount: 40,
        pageSizeOptions: [4],
        paginationModel: { page: 2, pageSize: 4 },
        onPaginationModelChange,
      });

      expect(column('patient')).toEqual(['Cho', 'Abara', 'Baker', 'Diaz']);
      expect(screen.getByText('9–12 of 40')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Go to next page' }));

      expect(onPaginationModelChange).toHaveBeenCalledWith({ page: 3, pageSize: 4 });
    });

    it('shows every row when the footer is hidden', () => {
      renderTable({ hideFooter: true, initialState: { pagination: { paginationModel: { pageSize: 2 } } } });

      expect(bodyRows()).toHaveLength(4);
      expect(screen.queryByRole('button', { name: 'Go to next page' })).toBeNull();
    });

    it('steps back to the last page when filtering leaves the current one empty', () => {
      const props: Partial<DataTableProps<Claim>> = {
        pageSizeOptions: [2],
        initialState: { pagination: { paginationModel: { pageSize: 2, page: 1 } } },
      };
      const { rerender } = renderTable(props);
      expect(column('patient')).toEqual(['Baker', 'Diaz']);

      rerender(
        <DataTable
          rows={CLAIMS}
          columns={COLUMNS}
          {...props}
          filterModel={{ items: [{ field: 'patient', operator: 'contains', value: 'cho' }] }}
        />
      );

      expect(column('patient')).toEqual(['Cho']);
    });
  });

  describe('filtering', () => {
    it('keeps the rows that pass every filter', () => {
      renderTable({
        filterModel: {
          items: [
            { field: 'payer', operator: 'equals', value: 'aetna' },
            { field: 'billed', operator: '>', value: '100' },
          ],
        },
      });

      expect(column('patient')).toEqual(['Cho']);
    });

    it('ignores a filter with no value yet', () => {
      renderTable({ filterModel: { items: [{ field: 'payer', operator: 'contains' }] } });

      expect(bodyRows()).toHaveLength(4);
    });

    it('says so when the filters leave nothing', () => {
      renderTable({ filterModel: { items: [{ field: 'patient', operator: 'equals', value: 'nobody' }] } });

      expect(screen.getByText('No results found.')).toBeInTheDocument();
    });

    it('applies a column’s own operators', () => {
      const columns: DataTableColumn<Claim>[] = [
        {
          ...COLUMNS[0],
          filterOperators: [
            {
              label: 'is longer than',
              value: 'longerThan',
              getApplyFilterFn: (item) => (item.value ? (value: string) => value.length > item.value : null),
            },
          ],
        },
      ];
      renderTable({ columns, filterModel: { items: [{ field: 'patient', operator: 'longerThan', value: 4 }] } });

      expect(column('patient')).toEqual(['Abara', 'Baker']);
    });

    it('lets the user add a filter from the toolbar', () => {
      renderTable({ toolbar: { filters: true } });

      fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
      fireEvent.click(screen.getByRole('button', { name: 'Add filter' }));
      fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'ba' } });

      expect(column('patient')).toEqual(['Abara', 'Baker']);
    });

    it('shows how many filters are applied on the Filters button', () => {
      renderTable({
        toolbar: { filters: true },
        filterModel: {
          items: [
            { field: 'payer', operator: 'equals', value: 'aetna' },
            { field: 'billed', operator: '>', value: '100' },
          ],
        },
      });

      expect(screen.getByRole('button', { name: 'Filters, 2 applied' })).toHaveTextContent('Filters2');
    });

    it('leaves filtering to the server in server mode', () => {
      renderTable({
        filterMode: 'server',
        filterModel: { items: [{ field: 'patient', operator: 'equals', value: 'nobody' }] },
      });

      expect(bodyRows()).toHaveLength(4);
    });
  });

  describe('row selection', () => {
    const checkboxOf = (row: HTMLElement): HTMLElement => within(row).getByRole('checkbox');

    it('reports the ids of the ticked rows', () => {
      const onRowSelectionModelChange = vi.fn();
      renderTable({ checkboxSelection: true, onRowSelectionModelChange });

      fireEvent.click(checkboxOf(bodyRows()[1]));
      fireEvent.click(checkboxOf(bodyRows()[3]));

      expect(onRowSelectionModelChange).toHaveBeenLastCalledWith(['c2', 'c4']);
      expect(screen.getByText('2 rows selected')).toBeInTheDocument();
    });

    it('selects every selectable row from the header', () => {
      const onRowSelectionModelChange = vi.fn();
      renderTable({
        checkboxSelection: true,
        isRowSelectable: ({ row }) => row.payer !== null,
        onRowSelectionModelChange,
      });

      expect(checkboxOf(bodyRows()[2])).toBeDisabled();

      fireEvent.click(screen.getByRole('checkbox', { name: 'Select all rows' }));

      expect(onRowSelectionModelChange).toHaveBeenLastCalledWith(['c1', 'c2', 'c4']);
    });

    it('covers only the page on screen when asked to', () => {
      const onRowSelectionModelChange = vi.fn();
      renderTable({
        checkboxSelection: true,
        checkboxSelectionVisibleOnly: true,
        pageSizeOptions: [2],
        initialState: { pagination: { paginationModel: { pageSize: 2 } } },
        onRowSelectionModelChange,
      });

      fireEvent.click(screen.getByRole('checkbox', { name: 'Select all rows' }));

      expect(onRowSelectionModelChange).toHaveBeenLastCalledWith(['c1', 'c2']);
    });

    it('does not open the row when its checkbox is ticked', () => {
      const onRowClick = vi.fn();
      renderTable({ checkboxSelection: true, onRowClick });

      fireEvent.click(checkboxOf(bodyRows()[0]));

      expect(onRowClick).not.toHaveBeenCalled();
    });

    it('drops rows that are gone from the selection', () => {
      const onRowSelectionModelChange = vi.fn();
      const props = { checkboxSelection: true, rowSelectionModel: ['c1', 'c4'], onRowSelectionModelChange };
      const { rerender } = renderTable(props);

      rerender(<DataTable rows={CLAIMS.slice(0, 2)} columns={COLUMNS} {...props} />);

      expect(onRowSelectionModelChange).toHaveBeenLastCalledWith(['c1']);
    });

    it('keeps them when collecting a selection across pages', () => {
      const onRowSelectionModelChange = vi.fn();
      const props = {
        checkboxSelection: true,
        keepNonExistentRowsSelected: true,
        rowSelectionModel: ['c1', 'c4'],
        onRowSelectionModelChange,
      };
      const { rerender } = renderTable(props);

      rerender(<DataTable rows={CLAIMS.slice(0, 2)} columns={COLUMNS} {...props} />);
      fireEvent.click(checkboxOf(bodyRows()[1]));

      expect(onRowSelectionModelChange).toHaveBeenLastCalledWith(['c1', 'c4', 'c2']);
    });
  });

  describe('rows', () => {
    it('opens a row on click, Enter and Space', () => {
      const onRowClick = vi.fn();
      renderTable({ onRowClick });
      const row = bodyRows()[2];

      fireEvent.click(row);
      fireEvent.keyDown(row, { key: 'Enter' });
      fireEvent.keyDown(row, { key: ' ' });

      expect(onRowClick).toHaveBeenCalledTimes(3);
      expect(onRowClick.mock.calls[1][0]).toEqual({ id: 'c3', row: CLAIMS[2] });
    });

    it('puts one row in the tab order and moves between rows with the arrow keys', () => {
      renderTable({ onRowClick: vi.fn() });
      const rows = bodyRows();
      expect(rows.map((row) => row.tabIndex)).toEqual([0, -1, -1, -1]);

      rows[0].focus();
      fireEvent.keyDown(rows[0], { key: 'ArrowDown' });
      expect(rows[1]).toHaveFocus();
      // Tab now comes back to the row the user left
      expect(bodyRows().map((row) => row.tabIndex)).toEqual([-1, 0, -1, -1]);

      fireEvent.keyDown(rows[1], { key: 'End' });
      expect(rows[3]).toHaveFocus();
      fireEvent.keyDown(rows[3], { key: 'ArrowUp' });
      expect(rows[2]).toHaveFocus();
    });

    it('leaves keys pressed inside a cell to the control they were pressed on', () => {
      const onRowClick = vi.fn();
      renderTable({ onRowClick, columns: [{ field: 'patient', renderCell: () => <a href="/patient">open</a> }] });

      fireEvent.keyDown(within(bodyRows()[0]).getByRole('link'), { key: 'Enter' });

      expect(onRowClick).not.toHaveBeenCalled();
    });

    it('adds the caller’s class to a row', () => {
      renderTable({ getRowClassName: ({ row }) => (row.payer ? '' : 'self-pay') });

      expect(bodyRows()[2]).toHaveClass('self-pay');
      expect(bodyRows()[0]).not.toHaveClass('self-pay');
    });

    it('shows a spinner while loading and a message when there is nothing', () => {
      const { rerender } = render(<DataTable rows={[]} columns={COLUMNS} loading />);
      expect(screen.getByRole('progressbar')).toBeInTheDocument();

      rerender(<DataTable rows={[]} columns={COLUMNS} noRowsLabel="No claims yet." />);
      expect(screen.getByText('No claims yet.')).toBeInTheDocument();
    });
  });

  describe('columns', () => {
    it('hides the columns the visibility model turns off', () => {
      renderTable({ columnVisibilityModel: { payer: false } });

      expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Patient', 'Billed']);
      expect(within(bodyRows()[0]).getAllByRole('cell')).toHaveLength(2);
    });

    it('lets the user hide a column from the toolbar', () => {
      const onColumnVisibilityModelChange = vi.fn();
      renderTable({ toolbar: { columns: true }, onColumnVisibilityModelChange });

      fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Payer' }));

      expect(onColumnVisibilityModelChange).toHaveBeenCalledWith({ payer: false });
      expect(screen.queryByRole('columnheader', { name: 'Payer' })).toBeNull();
    });

    it('shows the columns in the order given', () => {
      renderTable({ columnOrder: ['billed', 'patient', 'payer'] });

      expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
        'Billed',
        'Patient',
        'Payer',
      ]);
    });

    it('moves a header dropped on another and reports the new order', () => {
      const onColumnOrderChange = vi.fn();
      renderTable({ columnReordering: true, onColumnOrderChange });
      const dataTransfer = { setData: vi.fn(), effectAllowed: '' };

      fireEvent.dragStart(screen.getByRole('columnheader', { name: 'Billed' }), { dataTransfer });
      fireEvent.dragOver(screen.getByRole('columnheader', { name: 'Patient' }), { dataTransfer });
      fireEvent.drop(screen.getByRole('columnheader', { name: 'Patient' }), { dataTransfer });

      expect(onColumnOrderChange).toHaveBeenCalledWith(['billed', 'patient', 'payer']);
      expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
        'Billed',
        'Patient',
        'Payer',
      ]);
    });

    it('keeps a pinned column at its edge', () => {
      renderTable({ pinnedColumns: { right: ['patient'] } });

      expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
        'Payer',
        'Billed',
        'Patient',
      ]);
      expect(within(bodyRows()[0]).getAllByRole('cell')[2]).toHaveStyle({ right: '0px' });
    });
  });

  describe('column menu', () => {
    // The button is hidden until its header is hovered or focused, so it is found by its label
    // rather than by role.
    const openMenu = (headerName: string): void => {
      fireEvent.click(screen.getByLabelText(`${headerName} column menu`));
    };
    const choose = (itemName: string): void => {
      fireEvent.click(screen.getByRole('menuitem', { name: itemName }));
    };

    it('is offered only by tables that ask for it, and not on a column that opts out', () => {
      const { unmount } = renderTable();
      expect(screen.queryByLabelText(/column menu/)).toBeNull();
      unmount();

      renderTable({ columnMenu: true, columns: [COLUMNS[0], { ...COLUMNS[1], disableColumnMenu: true }] });
      expect(screen.getAllByLabelText(/column menu/)).toHaveLength(1);
    });

    it('keeps its button out of the header’s name while the button is hidden', () => {
      renderTable({ columnMenu: true });

      expect(screen.getByRole('columnheader', { name: 'Patient' })).toBeInTheDocument();
      // a header is not a labelled field: pages look their own inputs up by label
      expect(screen.queryByLabelText('Patient')).toBeNull();
    });

    it('sorts the column either way and removes the sort', () => {
      renderTable({ columnMenu: true });

      openMenu('Patient');
      choose('Sort descending');
      expect(column('patient')).toEqual(['Diaz', 'Cho', 'Baker', 'Abara']);

      openMenu('Patient');
      // the direction already applied is not offered again
      expect(screen.queryByRole('menuitem', { name: 'Sort descending' })).toBeNull();
      choose('Sort ascending');
      expect(column('patient')).toEqual(['Abara', 'Baker', 'Cho', 'Diaz']);

      openMenu('Patient');
      choose('Unsort');
      expect(column('patient')).toEqual(['Cho', 'Abara', 'Baker', 'Diaz']);
    });

    it('replaces a sort on another column', () => {
      const onSortModelChange = vi.fn();
      renderTable({ columnMenu: true, onSortModelChange });
      fireEvent.click(header('Billed'));

      openMenu('Patient');
      choose('Sort ascending');

      expect(onSortModelChange).toHaveBeenLastCalledWith([{ field: 'patient', sort: 'asc' }]);
    });

    it('opens the filter panel on a filter for the column, ready to type in', () => {
      renderTable({ columnMenu: true });

      openMenu('Payer');
      choose('Filter');

      expect(screen.getByRole('combobox', { name: 'Column' })).toHaveTextContent('Payer');
      const value = screen.getByLabelText('Value');
      expect(value).toHaveFocus();
      fireEvent.change(value, { target: { value: 'cig' } });
      expect(column('patient')).toEqual(['Abara']);
    });

    it('reuses the filter the column already has', () => {
      const onFilterModelChange = vi.fn();
      renderTable({
        columnMenu: true,
        filterModel: { items: [{ id: 1, field: 'payer', operator: 'contains', value: 'aet' }] },
        onFilterModelChange,
      });

      openMenu('Payer');
      choose('Filter');

      expect(onFilterModelChange).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Value')).toHaveValue('aet');
    });

    it('offers no filter where filtering is off', () => {
      renderTable({ columnMenu: true, disableColumnFilter: true });

      openMenu('Payer');

      expect(screen.queryByRole('menuitem', { name: 'Filter' })).toBeNull();
      expect(screen.getByRole('menuitem', { name: 'Hide column' })).toBeInTheDocument();
    });

    it('hides the column, and brings it back from Manage columns', () => {
      renderTable({ columnMenu: true });

      openMenu('Payer');
      choose('Hide column');
      expect(screen.queryByRole('columnheader', { name: 'Payer', hidden: true })).toBeNull();

      openMenu('Patient');
      choose('Manage columns');
      fireEvent.click(screen.getByRole('checkbox', { name: 'Payer' }));
      expect(screen.getByRole('columnheader', { name: 'Payer', hidden: true })).toBeInTheDocument();
    });

    it('will not hide the last column on screen', () => {
      renderTable({ columnMenu: true, columnVisibilityModel: { payer: false, billed: false } });

      openMenu('Patient');

      expect(screen.getByRole('menuitem', { name: 'Hide column' })).toHaveAttribute('aria-disabled', 'true');
    });
  });

  describe('detail panels', () => {
    const detail = ({ row }: { row: Claim }): ReactElement | null =>
      row.payer ? <span>Billed to {row.payer}</span> : null;

    it('adds a caret column before the checkboxes, with a caret only on rows that have a panel', () => {
      renderTable({ getDetailPanelContent: detail, checkboxSelection: true });

      const headers = screen.getAllByRole('columnheader');
      expect(headers[0]).toHaveAttribute('aria-label', 'Details');
      expect(within(headers[1]).getByRole('checkbox')).toBeInTheDocument();
      // Baker has no payer, so no panel
      expect(within(bodyRows()[2]).queryByRole('button', { name: 'Details' })).not.toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: 'Details' })).toHaveLength(3);
      expect(screen.getByRole('table')).toHaveAttribute('aria-colcount', '5');
    });

    it("opens a row's panel under it and closes it again, without clicking the row", () => {
      const onRowClick = vi.fn();
      renderTable({ getDetailPanelContent: detail, onRowClick });

      const caret = within(bodyRows()[0]).getByRole('button', { name: 'Details' });
      expect(caret).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(caret);

      expect(caret).toHaveAttribute('aria-expanded', 'true');
      const panel = screen.getByText('Billed to Aetna').closest('tr')!;
      expect(panel).toHaveAttribute('id', caret.getAttribute('aria-controls'));
      expect(panel.previousElementSibling).toHaveAttribute('data-id', 'c1');
      expect(onRowClick).not.toHaveBeenCalled();

      fireEvent.click(caret);
      expect(screen.queryByText('Billed to Aetna')).not.toBeInTheDocument();
    });

    it("takes the open rows from the caller and reports the caret's change", () => {
      const onChange = vi.fn();
      renderTable({
        getDetailPanelContent: detail,
        detailPanelExpandedRowIds: ['c2'],
        onDetailPanelExpandedRowIdsChange: onChange,
      });

      expect(screen.getByText('Billed to Cigna')).toBeInTheDocument();
      expect(screen.queryByText('Billed to Aetna')).not.toBeInTheDocument();

      fireEvent.click(within(bodyRows()[0]).getByRole('button', { name: 'Details' }));
      expect(onChange).toHaveBeenCalledWith(['c2', 'c1']);
    });

    it('lets a row click open the panel when the caller wires it', () => {
      const Expandable = (): ReactElement => {
        const [open, setOpen] = useState<(string | number)[]>([]);
        return (
          <DataTable
            rows={CLAIMS}
            columns={COLUMNS}
            getDetailPanelContent={detail}
            detailPanelExpandedRowIds={open}
            onDetailPanelExpandedRowIdsChange={setOpen}
            onRowClick={({ id }) => setOpen((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))}
          />
        );
      };
      render(<Expandable />);

      fireEvent.click(screen.getByText('Diaz'));
      expect(screen.getByText('Billed to Aetna')).toBeInTheDocument();
      expect(screen.getByText('Billed to Aetna').closest('tr')!.previousElementSibling).toHaveAttribute(
        'data-id',
        'c4'
      );
    });

    it('moves between rows with the arrow keys past an open panel', () => {
      renderTable({ getDetailPanelContent: detail, detailPanelExpandedRowIds: ['c1'], onRowClick: vi.fn() });

      const first = screen.getByText('Cho').closest('tr')!;
      first.focus();
      fireEvent.keyDown(first, { key: 'ArrowDown' });

      expect(document.activeElement).toHaveAttribute('data-id', 'c2');
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
      expect(document.activeElement).toBe(first);
    });
  });

  describe('CSV export', () => {
    const csvOf = (props: Partial<DataTableProps<Claim>> = {}): string => {
      const apiRef = createRef<DataTableApi>();
      renderTable({ apiRef, ...props });
      return apiRef.current!.getDataAsCsv();
    };

    it('writes the formatted values of the visible columns', () => {
      expect(csvOf({ columnVisibilityModel: { payer: false } }).split('\r\n')).toEqual([
        'Patient,Billed',
        'Cho,$120.00',
        'Abara,$45.00',
        'Baker,$300.00',
        'Diaz,$45.00',
      ]);
    });

    it('covers every page, filtered and sorted as on screen', () => {
      const csv = csvOf({
        pageSizeOptions: [1],
        initialState: {
          pagination: { paginationModel: { pageSize: 1 } },
          sorting: { sortModel: [{ field: 'patient', sort: 'asc' }] },
          filter: { filterModel: { items: [{ field: 'payer', operator: 'isNotEmpty' }] } },
        },
      });

      expect(csv.split('\r\n').map((line) => line.split(',')[0])).toEqual(['Patient', 'Abara', 'Cho', 'Diaz']);
    });

    it('leaves out a column that opts out of exports', () => {
      const columns = [COLUMNS[0], { ...COLUMNS[1], disableExport: true }];

      expect(csvOf({ columns }).split('\r\n')[0]).toBe('Patient');
    });

    it('quotes delimiters and defuses text a spreadsheet would run as a formula', () => {
      const rows: Claim[] = [
        { id: 'c1', patient: 'Cho, Min', payer: '=HYPERLINK("http://example.com")', billedCents: -500 },
      ];

      expect(csvOf({ rows, columns: COLUMNS.slice(0, 2) }).split('\r\n')[1]).toBe(
        '"Cho, Min","\'=HYPERLINK(""http://example.com"")"'
      );
    });
  });
});
