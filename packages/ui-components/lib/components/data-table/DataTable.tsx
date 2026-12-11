import {
  KeyboardArrowDown as DetailPanelCollapseIcon,
  KeyboardArrowRight as DetailPanelExpandIcon,
  MoreVert as ColumnMenuIcon,
} from '@mui/icons-material';
import {
  Checkbox,
  CircularProgress,
  IconButton,
  Popover,
  TablePagination,
  TableSortLabel,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  ColumnDef,
  columnFilteringFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnVisibilityFeature,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  FilterFn,
  functionalUpdate,
  rowPaginationFeature,
  rowSelectionFeature,
  RowSelectionState,
  rowSortingFeature,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  CSSProperties,
  DragEvent,
  isValidElement,
  KeyboardEvent,
  PointerEvent,
  ReactElement,
  ReactNode,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { dataTableClasses as classes } from './classes';
import { buildCsv, downloadCsv } from './csv';
import { DataTableColumnMenu } from './DataTableColumnMenu';
import { DataTableColumnsPanel } from './DataTableColumnsPanel';
import { DataTableFilterPanel, nextItemId } from './DataTableFilterPanel';
import { DataTableRoot } from './DataTableRoot';
import { DataTableToolbar } from './DataTableToolbar';
import { filterOperatorsFor, itemsByField, predicatesFor, RowPredicate } from './filterOperators';
import { CHECKBOX_COLUMN_WIDTH, DETAIL_TOGGLE_COLUMN_WIDTH, scaleForDensity, trackFor } from './layout';
import { comparatorFor } from './sorting';
import {
  DataTableApi,
  DataTableColumn,
  DataTableCsvOptions,
  DataTableDensity,
  DataTableFilterItem,
  DataTableFilterModel,
  DataTablePaginationModel,
  DataTableProps,
  DataTableRowId,
  DataTableRowParams,
  DataTableSortModel,
} from './types';

// TanStack Table computes the row model: which rows pass the filters, in what order, on which
// page, and which are selected. Everything drawn on screen is this component's.
const features = tableFeatures({
  columnVisibilityFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  rowPaginationFeature,
  paginatedRowModel: createPaginatedRowModel(),
  rowSelectionFeature,
});

type Features = typeof features;

const DEFAULT_PAGE_SIZE_OPTIONS = [25, 50, 100];
const DEFAULT_ROW_HEIGHT = 52;
const DEFAULT_HEADER_HEIGHT = 56;
// Past this many rows on screen, only the ones scrolled into view are in the DOM.
const VIRTUALIZE_ABOVE = 100;
const EMPTY_ROWS: readonly never[] = [];
const EMPTY_FILTER_MODEL: DataTableFilterModel = { items: [] };

const classNames = (...names: (string | false | undefined)[]): string => names.filter(Boolean).join(' ');

const alignClass = (align: DataTableColumn['align']): string | undefined => {
  if (align === 'right') return classes.alignRight;
  if (align === 'center') return classes.alignCenter;
  return undefined;
};

const valueOf = (column: DataTableColumn, row: any): unknown =>
  column.valueGetter ? column.valueGetter(row?.[column.field], row) : row?.[column.field];

function displayText(column: DataTableColumn, value: unknown): ReactNode {
  if (value === null || value === undefined) return '';
  if (isValidElement(value)) return value;
  if (typeof value === 'number' && column.type === 'number') return value.toLocaleString();
  if (value instanceof Date) {
    return column.type === 'date' ? value.toLocaleDateString() : value.toLocaleString();
  }
  return String(value);
}

// A value that is either handed in and reported back through `onChange` (controlled), or kept here.
function useModel<T>(controlled: T | undefined, initial: T, onChange?: (value: T) => void): [T, (value: T) => void] {
  const [own, setOwn] = useState(initial);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const set = useCallback((value: T): void => {
    setOwn(value);
    onChangeRef.current?.(value);
  }, []);
  return [controlled !== undefined ? controlled : own, set];
}

// Pages often build their column array inline. The same columns in a new array are not a change.
function useStableColumns<R>(columns: readonly DataTableColumn<R>[]): readonly DataTableColumn<R>[] {
  const ref = useRef(columns);
  const previous = ref.current;
  if (previous.length !== columns.length || previous.some((column, index) => column !== columns[index])) {
    ref.current = columns;
  }
  return ref.current;
}

interface ResizeDrag {
  field: string;
  index: number;
  startX: number;
  startWidth: number;
  width: number;
  minWidthOfRest: number;
}

export function DataTable<R = any>(props: DataTableProps<R>): ReactElement {
  const {
    rows,
    getRowId,
    loading = false,
    apiRef,
    autoHeight = false,
    rowHeight,
    columnHeaderHeight,
    sx,
    sortingMode = 'client',
    disableMultipleColumnsSorting = false,
    filterMode = 'client',
    disableColumnFilter = false,
    paginationMode = 'client',
    rowCount,
    pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
    hideFooter = false,
    checkboxSelection = false,
    checkboxSelectionVisibleOnly = false,
    isRowSelectable,
    keepNonExistentRowsSelected = false,
    columnMenu = false,
    columnReordering = false,
    pinnedColumns,
    disableColumnResize = false,
    onRowClick,
    getRowClassName,
    getDetailPanelContent,
    initialState,
    toolbar,
    footerActions,
    noRowsLabel,
  } = props;
  // an unpaginated table with no footer is the only way to see every row, so that is what hiding the
  // footer means unless pagination is asked for
  const paginated = props.pagination ?? !hideFooter;

  const columns = useStableColumns(props.columns);
  const columnByField = useMemo(() => new Map(columns.map((column) => [column.field, column])), [columns]);

  const getRowIdRef = useRef(getRowId);
  getRowIdRef.current = getRowId;
  const rowIdOf = useCallback(
    (row: R): DataTableRowId => (getRowIdRef.current ? getRowIdRef.current(row) : (row as { id: DataTableRowId }).id),
    []
  );
  const rowKeyOf = useCallback((row: R): string => String(rowIdOf(row)), [rowIdOf]);

  // ---- state: each slice is the caller's when they pass it, ours otherwise
  const [sortModel, setSortModel] = useModel<DataTableSortModel>(
    props.sortModel,
    initialState?.sorting?.sortModel ?? [],
    props.onSortModelChange
  );
  const [filterModel, setFilterModel] = useModel<DataTableFilterModel>(
    props.filterModel,
    initialState?.filter?.filterModel ?? EMPTY_FILTER_MODEL,
    props.onFilterModelChange
  );
  const [paginationModel, setPaginationModel] = useModel<DataTablePaginationModel>(
    props.paginationModel,
    {
      page: initialState?.pagination?.paginationModel?.page ?? 0,
      pageSize:
        initialState?.pagination?.paginationModel?.pageSize ??
        (pageSizeOptions.includes(100) ? 100 : pageSizeOptions[0] ?? 100),
    },
    props.onPaginationModelChange
  );
  const [columnVisibility, setColumnVisibility] = useModel(
    props.columnVisibilityModel,
    initialState?.columns?.columnVisibilityModel ?? {},
    props.onColumnVisibilityModelChange
  );
  const [columnOrder, setColumnOrder] = useModel<readonly string[]>(
    props.columnOrder,
    EMPTY_ROWS,
    props.onColumnOrderChange as ((order: readonly string[]) => void) | undefined
  );
  const [selection, setSelection] = useModel<readonly DataTableRowId[]>(
    props.rowSelectionModel,
    EMPTY_ROWS,
    props.onRowSelectionModelChange as ((model: readonly DataTableRowId[]) => void) | undefined
  );
  const [expandedIds, setExpandedIds] = useModel<readonly DataTableRowId[]>(
    props.detailPanelExpandedRowIds,
    EMPTY_ROWS,
    props.onDetailPanelExpandedRowIdsChange as ((ids: readonly DataTableRowId[]) => void) | undefined
  );
  const expandedKeys = useMemo(() => new Set(expandedIds.map(String)), [expandedIds]);
  const detailPanels = Boolean(getDetailPanelContent);
  const [density, setDensity] = useState<DataTableDensity>(props.density ?? initialState?.density ?? 'standard');
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  // The columns or filters panel. It opens under the toolbar button that asked for it, or, from a
  // column's menu, under the header row.
  const [panel, setPanel] = useState<{
    kind: 'columns' | 'filters';
    anchor: HTMLElement | null;
    focusField?: string;
  } | null>(null);
  const [columnMenuOpen, setColumnMenuOpen] = useState<{ field: string; anchor: HTMLElement } | null>(null);

  // ---- the same state, in the shape TanStack Table keeps it
  const sorting = useMemo(() => sortModel.map((item) => ({ id: item.field, desc: item.sort === 'desc' })), [sortModel]);
  const columnFilters = useMemo(
    () => [...itemsByField(filterModel)].map(([id, items]) => ({ id, value: items })),
    [filterModel]
  );
  const pagination = useMemo(
    () => ({ pageIndex: paginationModel.page, pageSize: paginationModel.pageSize }),
    [paginationModel.page, paginationModel.pageSize]
  );
  const rowSelection = useMemo(
    (): RowSelectionState => Object.fromEntries(selection.map((id) => [String(id), true as const])),
    [selection]
  );
  const pinnedLeft = pinnedColumns?.left?.join('\n') ?? '';
  const pinnedRight = pinnedColumns?.right?.join('\n') ?? '';
  const columnPinning = useMemo(
    () => ({
      start: pinnedLeft ? pinnedLeft.split('\n') : [],
      end: pinnedRight ? pinnedRight.split('\n') : [],
    }),
    [pinnedLeft, pinnedRight]
  );
  const orderState = useMemo(() => [...columnOrder], [columnOrder]);

  // Selection is kept by row key; this gets back the id as the caller typed it.
  const idByKey = useMemo(() => {
    const lookup = new Map<string, DataTableRowId>();
    selection.forEach((id) => lookup.set(String(id), id));
    rows.forEach((row) => {
      const id = rowIdOf(row);
      lookup.set(String(id), id);
    });
    return lookup;
  }, [rows, selection, rowIdOf]);

  const columnDefs = useMemo(
    () =>
      columns.map((column): ColumnDef<Features, any> => {
        const compare = comparatorFor(column);
        const filterFn: FilterFn<Features, any> = Object.assign(
          (row: { getValue: (id: string) => unknown; original: unknown }, columnId: string, tests: RowPredicate[]) =>
            tests.every((test) => test(row.getValue(columnId), row.original)),
          {
            // run once per filter change, not once per row
            resolveFilterValue: (items: DataTableFilterItem[]) => predicatesFor(column, items),
            autoRemove: () => false,
          }
        );
        return {
          id: column.field,
          accessorFn: (row) => valueOf(column, row),
          header: column.headerName ?? column.field,
          enableSorting: column.sortable !== false,
          enableColumnFilter: column.filterable !== false,
          enableHiding: column.hideable !== false,
          sortFn: (a, b, columnId) => compare(a.getValue(columnId), b.getValue(columnId)),
          // the comparator places empty values itself
          sortUndefined: false,
          filterFn,
        };
      }),
    [columns]
  );

  // A cell's content. `renderCell` is called as a function, not mounted as a component, so a page
  // that builds its columns inline does not remount every cell each time it renders.
  const cellContent = (column: DataTableColumn<R>, row: R, value: unknown): ReactNode => {
    const formattedValue = column.valueFormatter ? column.valueFormatter(value, row) : value;
    if (column.renderCell) {
      return column.renderCell({ id: rowIdOf(row), field: column.field, row, value, formattedValue });
    }
    return <span className={classes.cellContent}>{displayText(column, formattedValue)}</span>;
  };

  const isRowSelectableRef = useRef(isRowSelectable);
  isRowSelectableRef.current = isRowSelectable;

  const serverPagination = paginationMode === 'server';
  const table = useTable({
    features,
    columns: columnDefs,
    // an empty page is the same empty page, whatever array it arrived in
    data: (rows.length ? rows : EMPTY_ROWS) as R[],
    getRowId: rowKeyOf,
    state: {
      sorting,
      columnFilters,
      pagination,
      rowSelection,
      columnVisibility,
      columnOrder: orderState,
      columnPinning,
    },
    onSortingChange: (updater) =>
      setSortModel(
        functionalUpdate(updater, sorting).map((item) => ({ field: item.id, sort: item.desc ? 'desc' : 'asc' }))
      ),
    onPaginationChange: (updater) => {
      const next = functionalUpdate(updater, pagination);
      if (next.pageIndex !== pagination.pageIndex || next.pageSize !== pagination.pageSize) {
        setPaginationModel({ page: next.pageIndex, pageSize: next.pageSize });
      }
    },
    onRowSelectionChange: (updater) => {
      const next = functionalUpdate(updater, rowSelection);
      setSelection(
        Object.keys(next)
          .filter((key) => next[key])
          .map((key) => idByKey.get(key) ?? key)
      );
    },
    onColumnVisibilityChange: (updater) => setColumnVisibility(functionalUpdate(updater, columnVisibility)),
    manualSorting: sortingMode === 'server',
    manualFiltering: filterMode === 'server',
    manualPagination: serverPagination,
    rowCount: serverPagination ? rowCount ?? rows.length : undefined,
    enableMultiSort: !disableMultipleColumnsSorting,
    isMultiSortEvent: (event) => {
      const { shiftKey, ctrlKey, metaKey } = event as { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean };
      return Boolean(shiftKey || ctrlKey || metaKey);
    },
    // first click sorts ascending for every column type
    sortDescFirst: false,
    // the page is kept in range below, without jumping to the first page whenever rows change
    autoResetPageIndex: false,
    enableRowSelection: (row) =>
      isRowSelectableRef.current
        ? isRowSelectableRef.current({ id: rowIdOf(row.original as R), row: row.original as R })
        : true,
  });

  // ---- rows
  const allRows = table.getPrePaginatedRowModel().rows;
  const total = serverPagination ? rowCount ?? rows.length : allRows.length;
  const lastPage = Math.max(0, Math.ceil(total / paginationModel.pageSize) - 1);
  const page = Math.min(paginationModel.page, lastPage);
  const bodyRows = paginated ? table.getRowModel().rows : allRows;

  // Filtering or a shorter list can leave the current page past the end.
  useEffect(() => {
    if (!paginated || serverPagination || loading) return;
    if (paginationModel.page > lastPage) setPaginationModel({ ...paginationModel, page: lastPage });
  }, [paginated, serverPagination, loading, lastPage, paginationModel, setPaginationModel]);

  // Rows that are gone are no longer selected, unless the caller is collecting across pages.
  useEffect(() => {
    if (keepNonExistentRowsSelected || loading || selection.length === 0) return;
    const present = new Set(rows.map(rowKeyOf));
    const kept = selection.filter((id) => present.has(String(id)));
    if (kept.length !== selection.length) setSelection(kept);
  }, [rows, selection, keepNonExistentRowsSelected, loading, rowKeyOf, setSelection]);

  // ---- layout
  const rowHeightPx = scaleForDensity(typeof rowHeight === 'number' ? rowHeight : DEFAULT_ROW_HEIGHT, density);
  const headerHeightPx = scaleForDensity(columnHeaderHeight ?? DEFAULT_HEADER_HEIGHT, density);
  // pinned columns sit at the edges, whatever their place in the column order
  const visibleColumns = [
    ...table.getStartVisibleLeafColumns(),
    ...table.getCenterVisibleLeafColumns(),
    ...table.getEndVisibleLeafColumns(),
  ];
  const tracks = visibleColumns.map((column) => trackFor(columnByField.get(column.id)!, columnWidths[column.id]));
  // the caret column, then the checkboxes, lead every row
  const toggleWidth = detailPanels ? DETAIL_TOGGLE_COLUMN_WIDTH : 0;
  const checkboxWidth = checkboxSelection ? CHECKBOX_COLUMN_WIDTH : 0;
  const leadingWidth = toggleWidth + checkboxWidth;
  const minWidth = leadingWidth + tracks.reduce((sum, track) => sum + track.minWidth, 0);
  // each column's track can be overridden by a variable while its edge is being dragged
  const template = [
    ...(detailPanels ? [`${DETAIL_TOGGLE_COLUMN_WIDTH}px`] : []),
    ...(checkboxSelection ? [`${CHECKBOX_COLUMN_WIDTH}px`] : []),
    ...tracks.map((track, index) => `var(--DataTable-column-${index}, ${track.template})`),
  ].join(' ');

  // where each pinned column sticks: after the pinned columns before it, or before the ones after
  const pinnedStyles = new Map<string, CSSProperties>();
  let pinnedLeftOffset = leadingWidth;
  visibleColumns.forEach((column, index) => {
    if (column.getIsPinned() !== 'start') return;
    pinnedStyles.set(column.id, { left: pinnedLeftOffset });
    pinnedLeftOffset += tracks[index].width ?? tracks[index].minWidth;
  });
  let pinnedRightOffset = 0;
  for (let index = visibleColumns.length - 1; index >= 0; index -= 1) {
    const column = visibleColumns[index];
    if (column.getIsPinned() !== 'end') continue;
    pinnedStyles.set(column.id, { right: pinnedRightOffset });
    pinnedRightOffset += tracks[index].width ?? tracks[index].minWidth;
  }
  const hasPinnedLeft = columnPinning.start.length > 0;

  const pinnedClass = (columnId: string): string | undefined => {
    const side = table.getColumn(columnId)?.getIsPinned();
    if (side === 'start') return classes.cellPinnedLeft;
    if (side === 'end') return classes.cellPinnedRight;
    return undefined;
  };

  // ---- virtual scrolling
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  // an open detail panel makes its row's height unknown ahead of time, so tables with panels draw every row
  const virtualized = !autoHeight && rowHeight !== 'auto' && !detailPanels && bodyRows.length > VIRTUALIZE_ABOVE;
  const virtualizer = useVirtualizer({
    count: virtualized ? bodyRows.length : 0,
    getScrollElement: () => scrollerRef.current,
    estimateSize: () => rowHeightPx,
    scrollMargin: headerHeightPx,
    overscan: 12,
    enabled: virtualized,
  });
  const virtualItems = virtualized ? virtualizer.getVirtualItems() : [];
  const renderedRows = virtualized ? virtualItems.map((item) => bodyRows[item.index]) : bodyRows;
  const bodyStyle: CSSProperties = {};
  if (virtualized && virtualItems.length > 0) {
    bodyStyle.paddingTop = virtualItems[0].start - headerHeightPx;
    bodyStyle.paddingBottom = virtualizer.getTotalSize() - virtualItems[virtualItems.length - 1].end;
  } else if (virtualized) {
    bodyStyle.height = virtualizer.getTotalSize();
  }
  if (bodyRows.length === 0) bodyStyle.minHeight = rowHeightPx * 2;

  // ---- export
  const getDataAsCsv = (options?: Pick<DataTableCsvOptions, 'allColumns'>): string => {
    const exported = (options?.allColumns ? table.getAllLeafColumns() : visibleColumns)
      .map((column) => columnByField.get(column.id)!)
      .filter((column) => !column.disableExport);
    return buildCsv(
      exported.map((column) => column.headerName ?? column.field),
      allRows.map((row) =>
        exported.map((column) => {
          const value = row.getValue(column.field);
          if (!column.valueFormatter) return value;
          const formatted = column.valueFormatter(value, row.original as R);
          return isValidElement(formatted) ? value : formatted;
        })
      )
    );
  };
  const exportDataAsCsv = (options?: DataTableCsvOptions): void =>
    downloadCsv(getDataAsCsv(options), options?.fileName ?? 'data-export', options?.utf8WithBom);
  const api: DataTableApi = { getDataAsCsv, exportDataAsCsv };
  const apiLatest = useRef(api);
  apiLatest.current = api;
  useImperativeHandle(
    apiRef,
    () => ({
      getDataAsCsv: (options) => apiLatest.current.getDataAsCsv(options),
      exportDataAsCsv: (options) => apiLatest.current.exportDataAsCsv(options),
    }),
    []
  );

  // ---- column resizing: the dragged width goes straight to the DOM, and into state on release
  const resizeRef = useRef<ResizeDrag | null>(null);
  const startResize = (event: PointerEvent<HTMLElement>, field: string, index: number): void => {
    const header = event.currentTarget.parentElement;
    if (!header) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const startWidth = header.getBoundingClientRect().width;
    resizeRef.current = {
      field,
      index,
      startX: event.clientX,
      startWidth,
      width: startWidth,
      minWidthOfRest: minWidth - tracks[index].minWidth,
    };
  };
  const moveResize = (event: PointerEvent<HTMLElement>): void => {
    const drag = resizeRef.current;
    const root = rootRef.current;
    if (!drag || !root) return;
    const column = columnByField.get(drag.field)!;
    const { width } = trackFor(column, drag.startWidth + event.clientX - drag.startX);
    drag.width = width!;
    root.style.setProperty(`--DataTable-column-${drag.index}`, `${drag.width}px`);
    root.style.setProperty('--DataTable-minWidth', `${drag.minWidthOfRest + drag.width}px`);
  };
  const endResize = (): void => {
    const drag = resizeRef.current;
    if (!drag) return;
    resizeRef.current = null;
    rootRef.current?.style.removeProperty(`--DataTable-column-${drag.index}`);
    setColumnWidths((widths) => ({ ...widths, [drag.field]: drag.width }));
  };
  const resetWidth = (field: string): void =>
    setColumnWidths((widths) => {
      const { [field]: _dropped, ...rest } = widths;
      return rest;
    });

  // ---- column reordering by dragging headers
  const draggedRef = useRef<string | null>(null);
  const dropColumn = (targetId: string): void => {
    const dragged = draggedRef.current;
    draggedRef.current = null;
    setDropTarget(null);
    if (!dragged || dragged === targetId) return;
    const order = table.getAllLeafColumns().map((column) => column.id);
    const from = order.indexOf(dragged);
    const to = order.indexOf(targetId);
    if (from < 0 || to < 0) return;
    order.splice(from, 1);
    order.splice(to, 0, dragged);
    setColumnOrder(order);
  };

  // ---- selection
  const allSelected = checkboxSelectionVisibleOnly ? table.getIsAllPageRowsSelected() : table.getIsAllRowsSelected();
  const someSelected = checkboxSelectionVisibleOnly ? table.getIsSomePageRowsSelected() : table.getIsSomeRowsSelected();
  const toggleAll = checkboxSelectionVisibleOnly
    ? table.getToggleAllPageRowsSelectedHandler()
    : table.getToggleAllRowsSelectedHandler();

  const paramsOf = (row: R): DataTableRowParams<R> => ({ id: rowIdOf(row), row });

  // Rows that open something are reachable from the keyboard as one tab stop: Tab lands on the row
  // last focused (the first to begin with), and the arrow keys move between rows.
  const tabStopRowId =
    activeRowId !== null && renderedRows.some((row) => row.id === activeRowId) ? activeRowId : renderedRows[0]?.id;

  const handleRowKeyDown = (event: KeyboardEvent<HTMLElement>, row: R): void => {
    // keys pressed on a link or button inside the row are that control's own
    if (event.target !== event.currentTarget) return;
    // a row's neighbours are rows, never the detail panel open between them
    const rowsInBody = Array.from(event.currentTarget.parentElement?.children ?? []).filter((element) =>
      element.classList.contains(classes.row)
    );
    const at = rowsInBody.indexOf(event.currentTarget);
    const neighbour: Record<string, Element | null | undefined> = {
      ArrowDown: rowsInBody[at + 1],
      ArrowUp: at > 0 ? rowsInBody[at - 1] : undefined,
      Home: rowsInBody[0],
      End: rowsInBody[rowsInBody.length - 1],
    };
    if (event.key in neighbour) {
      event.preventDefault();
      (neighbour[event.key] as HTMLElement | null | undefined)?.focus();
      return;
    }
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onRowClick?.(paramsOf(row), event);
  };

  // ---- column menu
  const menuColumn = columnMenuOpen ? columnByField.get(columnMenuOpen.field) : undefined;
  const menuTableColumn = columnMenuOpen ? table.getColumn(columnMenuOpen.field) : undefined;
  const filterFromMenu = (): void => {
    if (!menuColumn) return;
    // the panel opens on a filter for this column: the one it has, or a new one
    if (!filterModel.items.some((item) => item.field === menuColumn.field)) {
      setFilterModel({
        ...filterModel,
        items: [
          ...filterModel.items,
          {
            id: nextItemId(filterModel.items),
            field: menuColumn.field,
            operator: filterOperatorsFor(menuColumn)[0].value,
          },
        ],
      });
    }
    setPanel({ kind: 'filters', anchor: null, focusField: menuColumn.field });
  };

  const showToolbar =
    toolbar &&
    (toolbar.columns ||
      (toolbar.filters && !disableColumnFilter) ||
      toolbar.density ||
      toolbar.csvExport ||
      toolbar.actions);

  const columnCount = visibleColumns.length + (checkboxSelection ? 1 : 0) + (detailPanels ? 1 : 0);
  const detailPanelIdPrefix = useId();
  const toggleExpanded = (row: R): void => {
    const id = rowIdOf(row);
    setExpandedIds(
      expandedKeys.has(String(id)) ? expandedIds.filter((open) => String(open) !== String(id)) : [...expandedIds, id]
    );
  };

  let overlay: ReactNode = null;
  if (loading) overlay = <CircularProgress size={32} aria-label="Loading" />;
  else if (rows.length === 0) overlay = <Typography color="text.secondary">{noRowsLabel ?? 'No rows'}</Typography>;
  else if (bodyRows.length === 0) overlay = <Typography color="text.secondary">No results found.</Typography>;

  const rootStyle = {
    '--DataTable-columns': template,
    '--DataTable-minWidth': `${minWidth}px`,
    '--DataTable-rowHeight': `${rowHeightPx}px`,
    '--DataTable-headerHeight': `${headerHeightPx}px`,
  } as CSSProperties;

  return (
    <DataTableRoot ref={rootRef} className={classes.root} data-auto-height={autoHeight} style={rootStyle} sx={sx}>
      {showToolbar && (
        <DataTableToolbar
          options={toolbar}
          filterCount={filterModel.items.length}
          disableColumnFilter={disableColumnFilter}
          onOpenPanel={(kind, anchor) => setPanel({ kind, anchor })}
          density={density}
          onDensityChange={setDensity}
          onExport={exportDataAsCsv}
        />
      )}

      <div className={classes.main}>
        <div className={classes.scroller} ref={scrollerRef}>
          <table
            role="table"
            className={classes.table}
            aria-label={props['aria-label']}
            aria-rowcount={total + 1}
            aria-colcount={columnCount}
            aria-busy={loading}
          >
            <thead role="rowgroup" className={classes.columnHeaders}>
              <tr role="row">
                {detailPanels && (
                  <th
                    role="columnheader"
                    aria-label="Details"
                    className={classNames(
                      classes.columnHeader,
                      classes.cellDetailToggle,
                      hasPinnedLeft && classes.cellPinnedLeft
                    )}
                    style={hasPinnedLeft ? { left: 0 } : undefined}
                  />
                )}
                {checkboxSelection && (
                  <th
                    role="columnheader"
                    className={classNames(
                      classes.columnHeader,
                      classes.cellCheckbox,
                      hasPinnedLeft && classes.cellPinnedLeft
                    )}
                    style={hasPinnedLeft ? { left: toggleWidth } : undefined}
                  >
                    <Checkbox
                      size="small"
                      checked={allSelected}
                      indeterminate={!allSelected && someSelected}
                      onChange={toggleAll}
                      inputProps={{ 'aria-label': 'Select all rows' }}
                    />
                  </th>
                )}
                {visibleColumns.map((tableColumn, index) => {
                  const column = columnByField.get(tableColumn.id)!;
                  const sorted = tableColumn.getIsSorted();
                  const title = (
                    <span className={classes.columnHeaderTitle}>
                      {column.renderHeader ? column.renderHeader() : column.headerName ?? column.field}
                    </span>
                  );
                  // The whole header sorts on click, not just its title. The label sorts too, because
                  // Enter and Space on it call its handler without a click the header would see; a
                  // mouse click on it stops there, so the header does not sort a second time.
                  const sortable = tableColumn.getCanSort();
                  const toggleSorting = tableColumn.getToggleSortingHandler();
                  const label = sortable ? (
                    <TableSortLabel
                      active={Boolean(sorted)}
                      direction={sorted || 'asc'}
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleSorting?.(event);
                      }}
                    >
                      {title}
                      {sorted && sorting.length > 1 && (
                        <span className={classes.sortIndex} aria-hidden="true">
                          {tableColumn.getSortIndex() + 1}
                        </span>
                      )}
                    </TableSortLabel>
                  ) : (
                    title
                  );
                  const reorderable = columnReordering && !column.disableReorder;
                  const resizable = !disableColumnResize && column.resizable !== false;
                  return (
                    <th
                      key={tableColumn.id}
                      role="columnheader"
                      data-field={tableColumn.id}
                      // a header drawn by `renderHeader` is still named by its `headerName`
                      aria-label={column.renderHeader ? column.headerName : undefined}
                      aria-sort={sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : undefined}
                      className={classNames(
                        classes.columnHeader,
                        sortable && classes.columnHeaderSortable,
                        alignClass(column.headerAlign ?? (column.type === 'number' ? 'right' : undefined)),
                        pinnedClass(tableColumn.id),
                        dropTarget === tableColumn.id && classes.columnHeaderDropTarget
                      )}
                      style={pinnedStyles.get(tableColumn.id)}
                      onClick={sortable ? toggleSorting : undefined}
                      draggable={reorderable || undefined}
                      onDragStart={
                        reorderable
                          ? (event: DragEvent<HTMLElement>) => {
                              draggedRef.current = tableColumn.id;
                              event.dataTransfer.effectAllowed = 'move';
                              event.dataTransfer.setData('text/plain', tableColumn.id);
                            }
                          : undefined
                      }
                      onDragOver={
                        reorderable
                          ? (event: DragEvent<HTMLElement>) => {
                              if (!draggedRef.current || draggedRef.current === tableColumn.id) return;
                              event.preventDefault();
                              if (dropTarget !== tableColumn.id) setDropTarget(tableColumn.id);
                            }
                          : undefined
                      }
                      onDrop={
                        reorderable
                          ? (event: DragEvent<HTMLElement>) => {
                              event.preventDefault();
                              dropColumn(tableColumn.id);
                            }
                          : undefined
                      }
                      onDragEnd={
                        reorderable
                          ? () => {
                              draggedRef.current = null;
                              setDropTarget(null);
                            }
                          : undefined
                      }
                    >
                      {column.description ? <Tooltip title={column.description}>{label}</Tooltip> : label}
                      {columnMenu && !column.disableColumnMenu && (
                        <IconButton
                          size="small"
                          className={classes.columnMenuButton}
                          aria-label={`${column.headerName ?? column.field} column menu`}
                          aria-haspopup="menu"
                          aria-expanded={columnMenuOpen?.field === tableColumn.id ? true : undefined}
                          onClick={(event) => {
                            // opening the menu is not sorting
                            event.stopPropagation();
                            setColumnMenuOpen({ field: tableColumn.id, anchor: event.currentTarget });
                          }}
                        >
                          <ColumnMenuIcon fontSize="small" />
                        </IconButton>
                      )}
                      {resizable && (
                        <span
                          className={classes.columnSeparator}
                          aria-hidden="true"
                          draggable={reorderable ? true : undefined}
                          // a drag that starts on the handle resizes; it must not also move the column
                          onDragStart={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                          }}
                          onPointerDown={(event) => startResize(event, tableColumn.id, index)}
                          onPointerMove={moveResize}
                          onPointerUp={endResize}
                          onPointerCancel={endResize}
                          // letting go of the handle is not a click on the header
                          onClick={(event) => event.stopPropagation()}
                          onDoubleClick={() => resetWidth(tableColumn.id)}
                        />
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody role="rowgroup" className={classes.body} style={bodyStyle}>
              {renderedRows.map((tableRow) => {
                const row = tableRow.original as R;
                const selected = checkboxSelection && tableRow.getIsSelected();
                const detailContent = getDetailPanelContent?.(paramsOf(row));
                const hasDetail = detailContent !== undefined && detailContent !== null && detailContent !== false;
                const expanded = hasDetail && expandedKeys.has(tableRow.id);
                const detailPanelId = `${detailPanelIdPrefix}-detail-${tableRow.id}`;
                return [
                  <tr
                    key={tableRow.id}
                    role="row"
                    data-id={tableRow.id}
                    data-fixed-height={rowHeight !== 'auto'}
                    aria-selected={checkboxSelection ? selected : undefined}
                    className={classNames(
                      classes.row,
                      onRowClick && classes.rowClickable,
                      selected && classes.rowSelected,
                      expanded && classes.rowExpanded,
                      getRowClassName?.(paramsOf(row))
                    )}
                    tabIndex={onRowClick ? (tableRow.id === tabStopRowId ? 0 : -1) : undefined}
                    onFocus={
                      onRowClick
                        ? (event) => event.target === event.currentTarget && setActiveRowId(tableRow.id)
                        : undefined
                    }
                    onClick={onRowClick ? (event) => onRowClick(paramsOf(row), event) : undefined}
                    onKeyDown={onRowClick ? (event) => handleRowKeyDown(event, row) : undefined}
                  >
                    {detailPanels && (
                      <td
                        role="cell"
                        className={classNames(
                          classes.cell,
                          classes.cellDetailToggle,
                          hasPinnedLeft && classes.cellPinnedLeft
                        )}
                        style={hasPinnedLeft ? { left: 0 } : undefined}
                        // opening the panel is not clicking the row
                        onClick={(event) => event.stopPropagation()}
                      >
                        {hasDetail && (
                          <IconButton
                            size="small"
                            aria-label="Details"
                            aria-expanded={expanded}
                            aria-controls={expanded ? detailPanelId : undefined}
                            onClick={() => toggleExpanded(row)}
                          >
                            {expanded ? (
                              <DetailPanelCollapseIcon fontSize="small" />
                            ) : (
                              <DetailPanelExpandIcon fontSize="small" />
                            )}
                          </IconButton>
                        )}
                      </td>
                    )}
                    {checkboxSelection && (
                      <td
                        role="cell"
                        className={classNames(
                          classes.cell,
                          classes.cellCheckbox,
                          hasPinnedLeft && classes.cellPinnedLeft
                        )}
                        style={hasPinnedLeft ? { left: toggleWidth } : undefined}
                        // ticking a row is not opening it
                        onClick={(event) => event.stopPropagation()}
                      >
                        <Checkbox
                          size="small"
                          checked={tableRow.getIsSelected()}
                          disabled={!tableRow.getCanSelect()}
                          onChange={tableRow.getToggleSelectedHandler()}
                          inputProps={{ 'aria-label': 'Select row' }}
                        />
                      </td>
                    )}
                    {visibleColumns.map((tableColumn) => {
                      const column = columnByField.get(tableColumn.id)!;
                      return (
                        <td
                          key={tableColumn.id}
                          role="cell"
                          data-field={tableColumn.id}
                          className={classNames(
                            classes.cell,
                            alignClass(column.align ?? (column.type === 'number' ? 'right' : undefined)),
                            pinnedClass(tableColumn.id)
                          )}
                          style={pinnedStyles.get(tableColumn.id)}
                        >
                          {cellContent(column, row, tableRow.getValue(tableColumn.id))}
                        </td>
                      );
                    })}
                  </tr>,
                  expanded && (
                    <tr key={`${tableRow.id}-detail`} id={detailPanelId} className={classes.detailPanel}>
                      <td colSpan={columnCount}>{detailContent}</td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          </table>
        </div>
        {overlay && (
          <div className={classes.overlay} data-loading={loading}>
            {overlay}
          </div>
        )}
      </div>

      {!hideFooter && (
        <div className={classes.footer}>
          <span>
            {selection.length > 0 &&
              `${selection.length.toLocaleString()} ${selection.length === 1 ? 'row' : 'rows'} selected`}
          </span>
          <span style={{ display: 'flex', alignItems: 'center' }}>
            {footerActions}
            {paginated ? (
              <TablePagination
                component="div"
                count={total}
                page={page}
                rowsPerPage={paginationModel.pageSize}
                rowsPerPageOptions={pageSizeOptions}
                onPageChange={(_event, next) => setPaginationModel({ ...paginationModel, page: next })}
                onRowsPerPageChange={(event) => setPaginationModel({ page: 0, pageSize: Number(event.target.value) })}
              />
            ) : (
              <Typography variant="body2" sx={{ px: 2 }}>
                Total Rows: {total.toLocaleString()}
              </Typography>
            )}
          </span>
        </div>
      )}

      <DataTableColumnMenu
        anchor={columnMenuOpen?.anchor ?? null}
        sorted={menuTableColumn?.getIsSorted() ?? false}
        canSort={menuTableColumn?.getCanSort() ?? false}
        canFilter={!disableColumnFilter && menuColumn?.filterable !== false}
        // the last column on screen stays
        canHide={menuColumn?.hideable !== false && visibleColumns.length > 1}
        onClose={() => setColumnMenuOpen(null)}
        onSort={(direction) =>
          direction ? menuTableColumn?.toggleSorting(direction === 'desc', false) : menuTableColumn?.clearSorting()
        }
        onFilter={filterFromMenu}
        onHide={() => menuColumn && setColumnVisibility({ ...columnVisibility, [menuColumn.field]: false })}
        onManageColumns={() => setPanel({ kind: 'columns', anchor: null })}
      />
      <Popover
        open={panel !== null}
        // with no button to hang from, the panel sits under the header row
        anchorEl={panel?.anchor ?? scrollerRef.current}
        onClose={() => setPanel(null)}
        anchorOrigin={{ vertical: panel?.anchor ? 'bottom' : 'top', horizontal: 'left' }}
        slotProps={{ paper: { sx: panel?.anchor ? undefined : { mt: `${headerHeightPx}px` } } }}
      >
        {panel?.kind === 'columns' && (
          <DataTableColumnsPanel
            columns={columns}
            columnVisibility={columnVisibility}
            onColumnVisibilityChange={setColumnVisibility}
          />
        )}
        {panel?.kind === 'filters' && (
          <DataTableFilterPanel
            columns={columns}
            filterModel={filterModel}
            onFilterModelChange={setFilterModel}
            focusField={panel.focusField}
          />
        )}
      </Popover>
    </DataTableRoot>
  );
}
