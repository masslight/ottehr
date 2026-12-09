import { SxProps, Theme } from '@mui/material';
import { ComponentType, KeyboardEvent, MouseEvent, ReactNode, Ref } from 'react';

export type DataTableRowId = string | number;

export type DataTableSortDirection = 'asc' | 'desc';

export interface DataTableSortItem {
  field: string;
  sort: DataTableSortDirection;
}

// Several entries sort by the first, then break ties with the next.
export type DataTableSortModel = DataTableSortItem[];

export interface DataTablePaginationModel {
  // zero-based
  page: number;
  pageSize: number;
}

export interface DataTableFilterItem {
  // tells apart several filters on the same column
  id?: number | string;
  field: string;
  operator: string;
  // each operator defines the shape of its own value
  value?: any;
}

// A row is shown when it passes every item.
export interface DataTableFilterModel {
  items: DataTableFilterItem[];
}

export interface DataTableFilterInputProps {
  item: DataTableFilterItem;
  applyValue: (item: DataTableFilterItem) => void;
}

export interface DataTableFilterOperator<R = any> {
  label: string;
  value: string;
  // `null` means the item is incomplete and filters nothing out
  getApplyFilterFn: (item: DataTableFilterItem) => ((value: any, row: R) => boolean) | null;
  // the control that edits the item's value; none for operators such as "is empty"
  InputComponent?: ComponentType<DataTableFilterInputProps>;
}

export type DataTableColumnType = 'string' | 'number' | 'date' | 'dateTime' | 'boolean';

export type DataTableAlignment = 'left' | 'right' | 'center';

export interface DataTableCellParams<R = any, V = any> {
  id: DataTableRowId;
  field: string;
  row: R;
  // what `valueGetter` returned, or `row[field]`
  value: V;
  // `value` passed through `valueFormatter`
  formattedValue: unknown;
}

export interface DataTableColumn<R = any> {
  // the column's id, and the row property it reads unless `valueGetter` says otherwise
  field: string;
  headerName?: string;
  // shown as a tooltip on the header
  description?: string;
  // picks the default alignment, sort order and filter operators
  type?: DataTableColumnType;
  // fixed width in px; 100 when neither this nor `flex` is given
  width?: number;
  minWidth?: number;
  maxWidth?: number;
  // share of the leftover width, like CSS `flex-grow`
  flex?: number;
  align?: DataTableAlignment;
  headerAlign?: DataTableAlignment;
  sortable?: boolean;
  filterable?: boolean;
  hideable?: boolean;
  resizable?: boolean;
  disableReorder?: boolean;
  disableExport?: boolean;
  // leave this column without a menu in a table that has `columnMenu`
  disableColumnMenu?: boolean;
  // the value sorting, filtering and export work on
  valueGetter?: (value: any, row: R) => any;
  // how the value reads in a cell and in an export
  valueFormatter?: (value: any, row: R) => ReactNode;
  renderCell?: (params: DataTableCellParams<R>) => ReactNode;
  renderHeader?: () => ReactNode;
  // ascending comparison of two values; the table reverses it for descending
  sortComparator?: (a: any, b: any) => number;
  filterOperators?: DataTableFilterOperator<R>[];
}

export type DataTableDensity = 'compact' | 'standard' | 'comfortable';

export type DataTableColumnVisibilityModel = Record<string, boolean>;

export interface DataTablePinnedColumns {
  left?: string[];
  right?: string[];
}

export interface DataTableRowParams<R = any> {
  id: DataTableRowId;
  row: R;
}

export interface DataTableInitialState {
  pagination?: { paginationModel?: Partial<DataTablePaginationModel> };
  sorting?: { sortModel?: DataTableSortModel };
  filter?: { filterModel?: DataTableFilterModel };
  columns?: { columnVisibilityModel?: DataTableColumnVisibilityModel };
  density?: DataTableDensity;
}

export interface DataTableToolbarOptions {
  // a button listing the columns, to show or hide them
  columns?: boolean;
  // a button opening the filter panel
  filters?: boolean;
  density?: boolean;
  // a button downloading the rows as CSV
  csvExport?: boolean | DataTableCsvOptions;
  // extra controls, after the built-in ones
  actions?: ReactNode;
}

export interface DataTableCsvOptions {
  fileName?: string;
  // include the columns the user has hidden
  allColumns?: boolean;
  // start the file with a byte order mark, which Excel needs to read non-ASCII text as UTF-8
  utf8WithBom?: boolean;
}

export interface DataTableApi {
  // every row that passes the filters, in sorted order, for the visible columns
  getDataAsCsv: (options?: Pick<DataTableCsvOptions, 'allColumns'>) => string;
  exportDataAsCsv: (options?: DataTableCsvOptions) => void;
}

export interface DataTableProps<R = any> {
  rows: readonly R[];
  columns: readonly DataTableColumn<R>[];
  // defaults to `row.id`
  getRowId?: (row: R) => DataTableRowId;
  loading?: boolean;
  apiRef?: Ref<DataTableApi>;
  'aria-label'?: string;

  // --- layout
  // grow to fit the rows instead of filling the parent and scrolling inside it
  autoHeight?: boolean;
  density?: DataTableDensity;
  // px, or 'auto' to let each row be as tall as its content
  rowHeight?: number | 'auto';
  columnHeaderHeight?: number;
  sx?: SxProps<Theme>;

  // --- sorting
  // 'server' leaves the rows in the order given and only reports the model
  sortingMode?: 'client' | 'server';
  sortModel?: DataTableSortModel;
  onSortModelChange?: (model: DataTableSortModel) => void;
  disableMultipleColumnsSorting?: boolean;

  // --- filtering
  filterMode?: 'client' | 'server';
  filterModel?: DataTableFilterModel;
  onFilterModelChange?: (model: DataTableFilterModel) => void;
  disableColumnFilter?: boolean;

  // --- pagination
  // on by default; `false` shows every row
  pagination?: boolean;
  // 'server' treats `rows` as the current page of `rowCount` rows
  paginationMode?: 'client' | 'server';
  paginationModel?: DataTablePaginationModel;
  onPaginationModelChange?: (model: DataTablePaginationModel) => void;
  rowCount?: number;
  pageSizeOptions?: number[];
  hideFooter?: boolean;

  // --- selection
  checkboxSelection?: boolean;
  // the header checkbox covers the current page instead of every row
  checkboxSelectionVisibleOnly?: boolean;
  rowSelectionModel?: readonly DataTableRowId[];
  onRowSelectionModelChange?: (model: DataTableRowId[]) => void;
  isRowSelectable?: (params: DataTableRowParams<R>) => boolean;
  // keep ids selected after their rows leave `rows`, e.g. across server pages
  keepNonExistentRowsSelected?: boolean;

  // --- columns
  // a "⋮" button on each header, to sort, filter on or hide that column and to pick which columns show
  columnMenu?: boolean;
  columnVisibilityModel?: DataTableColumnVisibilityModel;
  onColumnVisibilityModelChange?: (model: DataTableColumnVisibilityModel) => void;
  // let headers be dragged to a new place
  columnReordering?: boolean;
  columnOrder?: readonly string[];
  onColumnOrderChange?: (order: string[]) => void;
  // pinned columns need a fixed `width`
  pinnedColumns?: DataTablePinnedColumns;
  disableColumnResize?: boolean;

  // --- rows
  // also fires for Enter and Space on a focused row
  onRowClick?: (params: DataTableRowParams<R>, event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) => void;
  getRowClassName?: (params: DataTableRowParams<R>) => string;

  // --- detail panels
  // content shown under a row while it is expanded; a row it returns nothing for has no caret. Giving it adds a
  // caret column at the start of the row, before the checkboxes, that opens and closes the row's panel
  getDetailPanelContent?: (params: DataTableRowParams<R>) => ReactNode;
  detailPanelExpandedRowIds?: readonly DataTableRowId[];
  onDetailPanelExpandedRowIdsChange?: (ids: DataTableRowId[]) => void;

  initialState?: DataTableInitialState;

  // --- chrome
  toolbar?: DataTableToolbarOptions;
  // controls shown in the footer, left of the pagination
  footerActions?: ReactNode;
  noRowsLabel?: ReactNode;
}
