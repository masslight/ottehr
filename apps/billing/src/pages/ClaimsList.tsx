import {
  Add as AddIcon,
  KeyboardArrowDown as KeyboardArrowDownIcon,
  Search as SearchIcon,
  ViewColumnOutlined as ViewColumnOutlinedIcon,
} from '@mui/icons-material';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  CircularProgress,
  InputAdornment,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  DataTableColumn,
  DataTablePaginationModel,
  DataTableRowId,
  DataTableSortModel,
} from 'ui-components/lib/components/data-table/types';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import { EXPORT_CLAIMS_MATCH_LIMIT } from 'utils/lib/types/data/billing/billing.constants';
import {
  CLAIM_SORT_FIELDS,
  ClaimSort,
  ClaimSortField,
  SearchBillingClaimsInputV2,
  UpdateBillingResourceInput,
} from 'utils/lib/types/data/billing/billing.schemas';
import {
  BillingClaimItem,
  BillingProviderOption,
  ServiceFacilityItem,
} from 'utils/lib/types/data/billing/billing.types';
import {
  CLAIM_STATUS_FIELDS_BY_KEY,
  ClaimStatusFieldKey,
  ClaimStatusValues,
  formatAntCaseString,
  isInvoiceableClaimStatus,
} from 'utils/lib/types/data/billing/claim-status';
import {
  CLAIMS_LIST_COLUMNS,
  ClaimsListColumnId,
  ClaimsListColumnVisibility,
  isClaimsListColumnVisible,
  isSortFieldShown,
  normalizeClaimsListColumnVisibility,
} from 'utils/lib/types/data/billing/claims-list-columns';
import {
  claimsListFiltersToSearchInput,
  ClaimsListFiltersV2,
  ClaimsListLayout,
  ClaimsListLayoutSchema,
  ClaimsListViewConfig,
  isSameClaimsListView,
  SavedClaimsListFilters,
  shownClaimsListColumnIds,
  toClaimsListFiltersV2,
} from 'utils/lib/types/data/billing/claims-list-view.schemas';
import { MAX_RUN_RULES_ENGINE_CLAIMS } from 'utils/lib/types/data/billing/rules-engine.schemas';
import { formatCurrency } from 'utils/lib/utils/convert';
import { z } from 'zod';
import {
  exportBillingClaims,
  getBillingClaimsExportStatus,
  runBillingRulesEngine,
  searchBillingClaims,
  tagBillingClaim,
  updateBillingResource,
} from '../api/api';
import { BillingDataTable } from '../components/BillingDataTable';
import { BulkTagAction, BulkTagDialog } from '../components/BulkTagDialog';
import { ClaimStatusFields } from '../components/claim/ClaimStatusFields';
import { ClaimFilterBar } from '../components/claim-filters/ClaimFilterBar';
import { FILTER_DEFS } from '../components/claim-filters/filterCatalog';
import {
  ActiveFilter,
  emptyFilterValue,
  filterBarFromConditions,
  filterConditions,
  fromStoredFilterBar,
  StoredFilterBarSchema,
  toStoredFilterBar,
} from '../components/claim-filters/filterValues';
import { ClaimsListColumnsDialog } from '../components/ClaimsListColumnsDialog';
import { ClaimStatusValueChip } from '../components/ClaimStatusValueChip';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { NioInvoiceDialog } from '../components/NioInvoiceDialog';
import { SendInvoiceDialog } from '../components/SendInvoiceDialog';
import { WarningIconWithTooltip } from '../components/WarningIconWithTooltip';
import { formatPatientResp, provisionalBalanceHint } from '../constants/claimStatus';
import { useApiClients } from '../hooks/useAppClients';
import { useInvoicingInBillingApp } from '../hooks/useInvoicingInBillingApp';
import { NIO_INVOICE_CHECKING, useNioInvoiceDisabledReason } from '../hooks/useNioInvoiceDisabledReason';
import { useFacilityOptionsSearch, useProviderOptionsSearch } from '../hooks/useOptionSearch';
import { downloadTextFile } from '../utils/downloadFile';
import { formatFacilityAddress } from '../utils/format';
import { pollExportTask } from '../utils/pollExportTask';

const CLAIMS_LIST_FILTERS_STORAGE_KEY = 'billing.claimsListFilters';

// The list as it's kept in browser storage for the session. A chosen patient is kept as their id and
// name only (see FILTER_OPTION_LOADERS): never the dob, address, clinical IDs, etc.
const StoredClaimsListViewSchema = z.object({
  searchText: z.string(),
  filterBar: StoredFilterBarSchema,
  paginationModel: z.object({ page: z.number(), pageSize: z.number() }),
  // A layout that doesn't read back falls to the default one, keeping the filters.
  layout: ClaimsListLayoutSchema.optional().catch(undefined),
});

function loadStoredClaimsListView(): z.output<typeof StoredClaimsListViewSchema> | null {
  try {
    const raw = sessionStorage.getItem(CLAIMS_LIST_FILTERS_STORAGE_KEY);
    // Anything else, such as the filters kept before they became conditions, is ignored.
    return raw ? StoredClaimsListViewSchema.safeParse(JSON.parse(raw)).data ?? null : null;
  } catch {
    return null;
  }
}

const toStoredView = ({
  filters,
  filterBar,
  layout,
  paginationModel,
}: ClaimsListViewState): z.input<typeof StoredClaimsListViewSchema> => ({
  searchText: filters.searchText ?? '',
  filterBar: toStoredFilterBar(filterBar),
  paginationModel,
  layout,
});

// How the table shows each claims list column. Which columns there are, their labels, and their
// default order and visibility come from the shared column list (claims-list-columns.ts), which the
// claims export writes from too.
type ColumnDisplay = Omit<DataTableColumn, 'field' | 'headerName'>;

const currencyCol = (width: number): ColumnDisplay => ({
  width,
  align: 'right',
  headerAlign: 'right',
  valueFormatter: (value: number) => formatCurrency(value),
});

const statusCol = (key: ClaimStatusFieldKey): ColumnDisplay => {
  const field = CLAIM_STATUS_FIELDS_BY_KEY[key];
  return {
    width: key === 'arStage' ? 170 : 160,
    valueGetter: (_value, row: BillingClaimItem) => row.statuses?.[key] ?? '',
    renderCell: ({ value }) => <ClaimStatusValueChip field={field} code={value as string} />,
  };
};

const COLUMN_DISPLAY: Record<ClaimsListColumnId, ColumnDisplay> = {
  claimId: { width: 300, valueGetter: (_value, row: BillingClaimItem) => row.id },
  patientName: { flex: 1, minWidth: 150 },
  patientDob: { width: 120 },
  serviceDate: { width: 120 },
  payerName: { flex: 1, minWidth: 160 },
  payerId: { width: 100 },
  nonInsurancePayerName: { width: 200 },
  memberId: { width: 140 },
  arStage: statusCol('arStage'),
  insuranceArStatus: statusCol('insuranceArStatus'),
  insurancePaidStatus: statusCol('insurancePaidStatus'),
  adjudicationStatus: statusCol('adjudicationStatus'),
  patientArStatus: statusCol('patientArStatus'),
  patientPaidStatus: statusCol('patientPaidStatus'),
  nonInsuranceArStatus: statusCol('nonInsuranceArStatus'),
  nonInsurancePaidStatus: statusCol('nonInsurancePaidStatus'),
  type: {
    minWidth: 130,
    valueFormatter: (value: string) => formatAntCaseString(value),
  },
  service: {
    minWidth: 130,
    valueFormatter: (value: string) => formatAntCaseString(value),
  },
  billed: currencyCol(100),
  allowed: currencyCol(100),
  insurancePaid: currencyCol(120),
  patientResp: {
    ...currencyCol(110),
    valueFormatter: (value: number | null) => formatPatientResp(value),
  },
  patientPaid: currencyCol(110),
  writeOffsTotal: currencyCol(110),
  claimBalance: {
    ...currencyCol(120),
    renderCell: ({ value, row }) => {
      const hint = provisionalBalanceHint(row as BillingClaimItem);
      return (
        <Stack direction="row" alignItems="center" justifyContent="flex-end" gap={0.5} sx={{ width: '100%' }}>
          {hint && <WarningIconWithTooltip tooltipText={hint} />}
          <span>{formatCurrency(value as number)}</span>
        </Stack>
      );
    },
  },
  adjudicated: {
    width: 120,
    valueFormatter: (value: boolean) => (value ? 'Yes' : 'No'),
  },
  facility: { width: 140 },
  renderingProvider: { width: 140 },
  responsibleParty: { width: 140 },
  tags: {
    minWidth: 160,
    valueFormatter: (value: string[] | undefined) => (value ?? []).join(', '),
  },
};

// Only the columns the claim search can sort by are sortable.
const columns = CLAIMS_LIST_COLUMNS.map(
  (column): DataTableColumn => ({
    ...COLUMN_DISPLAY[column.id],
    field: column.id,
    headerName: column.label,
    hideable: !column.alwaysVisible,
    sortable: (CLAIM_SORT_FIELDS as readonly string[]).includes(column.id),
  })
);

const toSortModel = (sort: ClaimSort | undefined): DataTableSortModel =>
  sort ? [{ field: sort.field, sort: sort.direction }] : [];

const fromSortModel = (model: DataTableSortModel): ClaimSort | undefined => {
  const [item] = model;
  if (!item?.sort || !(CLAIM_SORT_FIELDS as readonly string[]).includes(item.field)) return undefined;
  return { field: item.field as ClaimSortField, direction: item.sort };
};

export default function ClaimsList(): ReactElement {
  const [stored] = useState(() => loadStoredClaimsListView());
  const [state, setState] = useState<ClaimsListViewState | null>(null);

  useEffect(() => {
    if (!state) return;
    const timeout = window.setTimeout(() => {
      try {
        sessionStorage.setItem(CLAIMS_LIST_FILTERS_STORAGE_KEY, JSON.stringify(toStoredView(state)));
      } catch {
        // ignore storage errors (e.g. private browsing / quota exceeded)
      }
    }, 200);

    return () => window.clearTimeout(timeout);
  }, [state]);

  return (
    <ClaimsListView
      initialFilters={stored ? { searchText: stored.searchText, filters: [] } : undefined}
      initialFilterBar={stored ? fromStoredFilterBar(stored.filterBar) : undefined}
      initialLayout={stored?.layout}
      initialPaginationModel={stored?.paginationModel}
      onStateChange={setState}
    />
  );
}

export interface ClaimsListViewState extends ClaimsListViewConfig {
  // The chips on the filter bar, the unset ones included, which `filters` leaves out.
  filterBar: ActiveFilter[];
  paginationModel: DataTablePaginationModel;
}

interface ClaimsListViewProps {
  // Replaces the "Claims" heading.
  title?: ReactNode;
  // Extra header buttons, shown before Add Claim.
  actions?: ReactNode;
  // Where the list starts; read once, on mount.
  initialFilters?: SavedClaimsListFilters;
  // The filter bar's chips, in place of the ones initialFilters' conditions make.
  initialFilterBar?: ActiveFilter[];
  initialLayout?: ClaimsListLayout;
  initialPaginationModel?: DataTablePaginationModel;
  // Called with the filters, layout, and page whenever any of them changes.
  onStateChange?: (state: ClaimsListViewState) => void;
}

// The claims list: filters, a sortable grid whose columns can be moved and chosen, and the bulk claim
// actions. It starts from the filters and layout it's given and reports changes to them, so a page
// can keep them.
export function ClaimsListView({
  title,
  actions,
  initialFilters,
  initialFilterBar,
  initialLayout,
  initialPaginationModel,
  onStateChange,
}: ClaimsListViewProps): ReactElement {
  const navigate = useNavigate();
  const { oystehrZambda } = useApiClients();
  const invoicingInBillingApp = useInvoicingInBillingApp();

  const [claims, setClaims] = useState<BillingClaimItem[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [incomplete, setIncomplete] = useState(false);
  const [paginationModel, setPaginationModel] = useState<DataTablePaginationModel>(
    initialPaginationModel ?? { page: 0, pageSize: 25 }
  );
  const [columnOrder, setColumnOrder] = useState<string[] | undefined>(initialLayout?.columnOrder);
  const [columnVisibility, setColumnVisibility] = useState<ClaimsListColumnVisibility>(() =>
    normalizeClaimsListColumnVisibility(initialLayout?.columnVisibility)
  );
  const [columnsDialogOpen, setColumnsDialogOpen] = useState(false);
  const [sort, setSort] = useState<ClaimSort | undefined>(() =>
    initialLayout?.sort && isSortFieldShown(initialLayout.sort.field, columnVisibility) ? initialLayout.sort : undefined
  );
  // fetchClaims reads the sort from here, so a sort change can search before its state settles.
  const sortRef = useRef(sort);

  const [selected, setSelected] = useState<DataTableRowId[]>([]);
  const [runRulesModalOpen, setRunRulesModalOpen] = useState(false);
  const [submittingRunRules, setSubmittingRunRules] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [claimActionMenuAnchorEl, setClaimActionMenuAnchorEl] = useState<HTMLElement | null>(null);
  const [claimActionMenuOpen, setClaimActionMenuOpen] = useState(false);
  const [bulkAddTagModalOpen, setBulkAddTagModalOpen] = useState(false);
  const [bulkRemoveTagModalOpen, setBulkRemoveTagModalOpen] = useState(false);
  const [bulkUpdateStatusModalOpen, setBulkUpdateStatusModalOpen] = useState(false);
  const [bulkSetRPModalOpen, setBulkSetRPModalOpen] = useState(false);
  const [bulkSetBPModalOpen, setBulkSetBPModalOpen] = useState(false);
  const [bulkSetSFModalOpen, setBulkSetSFModalOpen] = useState(false);
  const [invoiceClaim, setInvoiceClaim] = useState<BillingClaimItem | null>(null);
  const [nioInvoiceClaimIds, setNioInvoiceClaimIds] = useState<string[] | null>(null);

  const [searchText, setSearchText] = useState(initialFilters?.searchText ?? '');
  const [filterBar, setFilterBar] = useState<ActiveFilter[]>(
    () => initialFilterBar ?? filterBarFromConditions(toClaimsListFiltersV2(initialFilters ?? {}).filters)
  );

  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Answers to superseded searches are dropped.
  const searchRequest = useRef(0);

  useEffect(() => {
    return (): void => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, []);

  const fetchClaims = useCallback(
    async (filters: ClaimsListFiltersV2, pagination: DataTablePaginationModel): Promise<void> => {
      if (!oystehrZambda) return;
      const request = ++searchRequest.current;
      setLoading(true);
      setError(null);
      setIncomplete(false);
      setSelected([]);
      try {
        const params: SearchBillingClaimsInputV2 = {
          ...claimsListFiltersToSearchInput(filters),
          ...(sortRef.current ? { sort: sortRef.current } : {}),
          pageSize: pagination.pageSize,
          offset: pagination.page * pagination.pageSize,
        };

        const data = await searchBillingClaims(oystehrZambda, params);
        if (request !== searchRequest.current) return;
        setClaims(data.claims ?? []);
        setTotalRows(data.total ?? 0);
        setIncomplete(Boolean(data.incomplete));
      } catch (err) {
        if (request !== searchRequest.current) return;
        setError(getApiError({ error: err, defaultError: 'Failed to load claims' }));
        setClaims([]);
        setTotalRows(0);
      } finally {
        if (request === searchRequest.current) setLoading(false);
      }
    },
    [oystehrZambda]
  );

  const viewFilters = useMemo(
    (): ClaimsListFiltersV2 => toClaimsListFiltersV2({ searchText, filters: filterConditions(filterBar) }),
    [searchText, filterBar]
  );

  const initialLoadDone = useRef(false);
  useEffect(() => {
    if (!oystehrZambda || initialLoadDone.current) return;
    initialLoadDone.current = true;
    void fetchClaims(viewFilters, paginationModel);
  }, [oystehrZambda, fetchClaims, viewFilters, paginationModel]);

  const layout = useMemo(
    (): ClaimsListLayout => ({
      ...(columnOrder ? { columnOrder } : {}),
      ...(Object.keys(columnVisibility).length ? { columnVisibility } : {}),
      ...(sort ? { sort } : {}),
    }),
    [columnOrder, columnVisibility, sort]
  );

  const columnVisibilityModel = useMemo(
    () =>
      Object.fromEntries(
        CLAIMS_LIST_COLUMNS.map((column) => [column.id, isClaimsListColumnVisible(column, columnVisibility)])
      ),
    [columnVisibility]
  );

  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;
  useEffect(() => {
    onStateChangeRef.current?.({
      filters: viewFilters,
      filterBar,
      layout,
      paginationModel,
    });
  }, [viewFilters, filterBar, layout, paginationModel]);

  const handleSortModelChange = (model: DataTableSortModel): void => {
    const next = fromSortModel(model);
    sortRef.current = next;
    setSort(next);
    applyFilters();
  };

  const handleColumnsApply = (next: ClaimsListColumnVisibility): void => {
    const visibility = normalizeClaimsListColumnVisibility(next);
    setColumnsDialogOpen(false);
    setColumnVisibility(visibility);
    if (sort && !isSortFieldShown(sort.field, visibility)) {
      handleSortModelChange([]);
    }
  };

  // Searches again from the first page, with the filters on screen unless given others.
  const applyFilters = (filters: ClaimsListFiltersV2 = viewFilters): void => {
    // This search takes in what was typed, so the one waiting on the typing isn't needed.
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    const firstPage = { ...paginationModel, page: 0 };
    setPaginationModel(firstPage);
    void fetchClaims(filters, firstPage);
  };

  const handleFilterBarChange = (next: ActiveFilter[]): void => {
    setFilterBar(next);
    const filters = { ...viewFilters, filters: filterConditions(next) };
    // Adding, removing or moving an unset chip finds the same claims.
    if (!isSameClaimsListView({ filters, layout: {} }, { filters: viewFilters, layout: {} })) applyFilters(filters);
  };

  const handleSearchChange = (value: string): void => {
    setSearchText(value);
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => applyFilters({ ...viewFilters, searchText: value }), 400);
  };

  const handlePaginationChange = (model: DataTablePaginationModel): void => {
    setPaginationModel(model);
    void fetchClaims(viewFilters, model);
  };

  // Every filter goes back to "All"; the chips stay where they are.
  const clearFilters = (): void => {
    setSearchText('');
    setFilterBar(filterBar.map((filter) => ({ ...filter, value: emptyFilterValue(FILTER_DEFS[filter.field]) })));
    applyFilters({ filters: [] });
  };

  const fetchClaimsWithCurrentFilters = useCallback(async () => {
    return fetchClaims(viewFilters, paginationModel);
  }, [viewFilters, fetchClaims, paginationModel]);

  // the tags on the selected claims, for bulk removal; selection covers only the visible page
  const selectedClaimTags = useMemo(() => {
    const ids = new Set(selected.map(String));
    return [...new Set(claims.filter((row) => ids.has(row.id)).flatMap((row) => row.tags))];
  }, [claims, selected]);

  const tagClaim = useCallback(
    async (claimId: string, action: BulkTagAction, tagName: string): Promise<unknown> => {
      if (!oystehrZambda) return;
      return tagBillingClaim(oystehrZambda, { claimId, action, tagName });
    },
    [oystehrZambda]
  );

  const hasFilters = Boolean(searchText) || viewFilters.filters.length > 0;

  const selectedInvoiceableClaim =
    selected.length === 1
      ? claims.find((claim) => claim.id === String(selected[0]) && isInvoiceableClaimStatus(claim.statuses))
      : undefined;

  const selectedClaimIds = useMemo(() => selected.map(String), [selected]);
  const nioInvoiceDisabledReason = useNioInvoiceDisabledReason(selectedClaimIds, claimActionMenuOpen);

  // Selection is limited to rows a rules engine applies to (any AR stage), and the backend picks
  // each claim's engine from its AR stage: one engine run is kicked off per claim, and each run
  // applies the configured rules, then performs its engine's success effect — submit to the payer
  // or make ready to invoice — or holds its claim, in the background.
  const handleRunRulesSubmit = useCallback(async (): Promise<void> => {
    if (!oystehrZambda || selected.length === 0) return;
    setSubmittingRunRules(true);
    try {
      await runBillingRulesEngine(oystehrZambda, {
        claimIds: selected.map(String),
        submissionType: 'new',
        submissionInsurance: 'primary',
      });
      enqueueSnackbar(
        `Rules started for ${selected.length} claim(s) — each claim will be submitted, made ready to invoice, ` +
          'or held shortly. Refresh to see the results.',
        { variant: 'info' }
      );
      setSelected([]);
    } catch (err) {
      enqueueSnackbar(
        getApiError({
          error: err,
          defaultError: 'Failed to submit claims',
        }),
        { variant: 'error' }
      );
    } finally {
      setSubmittingRunRules(false);
      setRunRulesModalOpen(false);
      void fetchClaims(viewFilters, paginationModel);
    }
  }, [oystehrZambda, selected, fetchClaims, viewFilters, paginationModel]);

  const handleExport = useCallback(async (): Promise<void> => {
    if (!oystehrZambda) return;
    setExporting(true);
    try {
      const { taskId } = await exportBillingClaims(oystehrZambda, {
        ...claimsListFiltersToSearchInput(viewFilters),
        // The export writes the columns on screen, in their on-screen order.
        columns: shownClaimsListColumnIds(layout),
      });
      const result = await pollExportTask({
        checkStatus: () => getBillingClaimsExportStatus(oystehrZambda, { taskId }),
      });

      if (result.status !== 'completed' || !result.downloadUrl) {
        enqueueSnackbar(result.error ?? 'Failed to export claims', { variant: 'error' });
        return;
      }

      const download = await fetch(result.downloadUrl);
      if (!download.ok) throw new Error(`Failed to download the export: ${download.status}`);
      downloadTextFile(`claims-${DateTime.now().toISODate()}.csv`, await download.text());

      if (result.incomplete) {
        enqueueSnackbar(
          'Some claims may be missing from this export. Narrow the search, or use the filters to export the rest.',
          { variant: 'warning' }
        );
      }
    } catch (err) {
      enqueueSnackbar(
        getApiError({
          error: err,
          defaultError: 'Failed to export claims',
        }),
        { variant: 'error' }
      );
    } finally {
      setExporting(false);
    }
  }, [oystehrZambda, viewFilters, layout]);

  return (
    <Box sx={{ p: 0 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 3 }}>
        {title ?? (
          <Typography variant="h4" color="primary.dark" fontWeight={600}>
            Claims
          </Typography>
        )}
        <Box sx={{ display: 'flex', gap: 1, flexShrink: 0 }}>
          {selected.length > 0 && (
            <>
              <Button
                variant="outlined"
                disabled={selected.length > MAX_RUN_RULES_ENGINE_CLAIMS}
                onClick={(event) => {
                  setClaimActionMenuAnchorEl(event.currentTarget);
                  setClaimActionMenuOpen(true);
                }}
                endIcon={<KeyboardArrowDownIcon />}
              >
                Actions
              </Button>
              <Menu
                id="claim-actions-menu"
                anchorEl={claimActionMenuAnchorEl}
                open={claimActionMenuOpen}
                onClose={() => setClaimActionMenuOpen(false)}
              >
                <MenuItem
                  onClick={() => {
                    setBulkAddTagModalOpen(true);
                    setClaimActionMenuOpen(false);
                  }}
                  disableRipple
                >
                  Add tag
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    setBulkRemoveTagModalOpen(true);
                    setClaimActionMenuOpen(false);
                  }}
                  disableRipple
                >
                  Remove tag
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    setBulkUpdateStatusModalOpen(true);
                    setClaimActionMenuOpen(false);
                  }}
                  disableRipple
                >
                  Update Status
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    setBulkSetRPModalOpen(true);
                    setClaimActionMenuOpen(false);
                  }}
                  disableRipple
                >
                  Set Rendering Provider
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    setBulkSetBPModalOpen(true);
                    setClaimActionMenuOpen(false);
                  }}
                  disableRipple
                >
                  Set Billing Provider
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    setBulkSetSFModalOpen(true);
                    setClaimActionMenuOpen(false);
                  }}
                  disableRipple
                >
                  Set Service Facility
                </MenuItem>
                {invoicingInBillingApp && (
                  <MenuItem
                    disabled={!selectedInvoiceableClaim}
                    onClick={() => {
                      setInvoiceClaim(selectedInvoiceableClaim ?? null);
                      setClaimActionMenuOpen(false);
                    }}
                    disableRipple
                  >
                    Send Patient Invoice
                  </MenuItem>
                )}
                {nioInvoiceDisabledReason ? (
                  // MenuList only moves focus between its direct children, which a disabled item
                  // skips anyway, so the item needs the span only while disabled.
                  <Tooltip title={nioInvoiceDisabledReason} placement="left">
                    <span>
                      <MenuItem disabled disableRipple>
                        Create NIO Invoice
                        {nioInvoiceDisabledReason === NIO_INVOICE_CHECKING && (
                          <CircularProgress size={14} sx={{ ml: 1 }} aria-hidden />
                        )}
                      </MenuItem>
                    </span>
                  </Tooltip>
                ) : (
                  <MenuItem
                    onClick={() => {
                      setNioInvoiceClaimIds(selectedClaimIds);
                      setClaimActionMenuOpen(false);
                    }}
                    disableRipple
                  >
                    Create NIO Invoice
                  </MenuItem>
                )}
              </Menu>
              <Button
                variant="outlined"
                disabled={selected.length > MAX_RUN_RULES_ENGINE_CLAIMS}
                onClick={() => setRunRulesModalOpen(true)}
              >
                Run Rules ({selected.length})
              </Button>
            </>
          )}
          {actions}
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => navigate('/claims/new')}>
            Add Claim
          </Button>
        </Box>
      </Box>

      <TextField
        fullWidth
        size="small"
        placeholder="Search by patient name, provider name, patient ID, PCN, or claim ID..."
        helperText="Names match from the start. Patient ID, PCN, and claim ID must be entered in full."
        value={searchText}
        onChange={(e) => handleSearchChange(e.target.value)}
        InputProps={{
          startAdornment: (
            <InputAdornment position="start">
              <SearchIcon fontSize="small" color="action" />
            </InputAdornment>
          ),
        }}
        sx={{ mb: 2 }}
      />

      <ClaimFilterBar
        filters={filterBar}
        onChange={handleFilterBarChange}
        onClear={hasFilters ? clearFilters : undefined}
        actions={
          <Button
            variant="outlined"
            size="small"
            startIcon={<ViewColumnOutlinedIcon />}
            onClick={() => setColumnsDialogOpen(true)}
          >
            Columns
          </Button>
        }
      />

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {incomplete && !error && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          Some claims may be missing from these results. Narrow the search, or use the filters to find a claim you
          expected to see.
        </Alert>
      )}

      {totalRows > EXPORT_CLAIMS_MATCH_LIMIT && !error && (
        <Alert severity="info" sx={{ mb: 2 }}>
          This search matches {totalRows.toLocaleString()} claims, but an export includes at most{' '}
          {EXPORT_CLAIMS_MATCH_LIMIT.toLocaleString()} records. Narrow the search to export the rest.
        </Alert>
      )}

      <BillingDataTable
        rows={claims}
        columns={columns}
        // the claim search sorts by one field
        sortingMode="server"
        disableMultipleColumnsSorting
        sortModel={toSortModel(sort)}
        onSortModelChange={handleSortModelChange}
        // a saved order that predates a column leaves that column after the ordered ones
        columnReordering
        columnOrder={columnOrder}
        onColumnOrderChange={setColumnOrder}
        columnVisibilityModel={columnVisibilityModel}
        loading={loading}
        rowCount={totalRows}
        paginationMode="server"
        paginationModel={paginationModel}
        onPaginationModelChange={handlePaginationChange}
        pageSizeOptions={[25, 50, 100]}
        onRowClick={(params) => navigate(`/claims/${params.id}`)}
        checkboxSelection
        checkboxSelectionVisibleOnly
        isRowSelectable={(params) => !!(params.row as BillingClaimItem).rulesEngine}
        rowSelectionModel={selected}
        onRowSelectionModelChange={setSelected}
        onExportCsv={() => void handleExport()}
        exporting={exporting}
        sx={{ height: 'calc(100vh - 310px)' }}
      />

      {columnsDialogOpen && (
        <ClaimsListColumnsDialog
          visibility={columnVisibility}
          onApply={handleColumnsApply}
          onClose={() => setColumnsDialogOpen(false)}
        />
      )}

      {/* Run Rules Modal */}
      <ConfirmDialog
        open={runRulesModalOpen}
        title="Run claim rules"
        confirmLabel="Run Rules"
        loading={submittingRunRules}
        onConfirm={() => void handleRunRulesSubmit()}
        onCancel={() => setRunRulesModalOpen(false)}
      >
        Run rules for {selected.length} claim(s)? Each claim runs its AR stage's rules engine — when every rule passes,
        Insurance Payer AR claims are submitted to the primary insurance payer and pre-invoice claims are made ready to
        invoice; a Hold keeps a claim for review.
      </ConfirmDialog>

      <BulkTagDialog
        open={bulkAddTagModalOpen}
        setOpen={setBulkAddTagModalOpen}
        action="add"
        ids={selected.map(String)}
        recordLabel="claims"
        tagRecord={tagClaim}
        refetch={fetchClaimsWithCurrentFilters}
      />
      <BulkTagDialog
        open={bulkRemoveTagModalOpen}
        setOpen={setBulkRemoveTagModalOpen}
        action="remove"
        ids={selected.map(String)}
        appliedTags={selectedClaimTags}
        recordLabel="claims"
        tagRecord={tagClaim}
        refetch={fetchClaimsWithCurrentFilters}
      />
      <BulkUpdateStatusModal
        open={bulkUpdateStatusModalOpen}
        setOpen={setBulkUpdateStatusModalOpen}
        selected={selected}
        refetch={fetchClaimsWithCurrentFilters}
      />
      <BulkSetRPModal
        open={bulkSetRPModalOpen}
        setOpen={setBulkSetRPModalOpen}
        selected={selected}
        refetch={fetchClaimsWithCurrentFilters}
      />
      <BulkSetBPModal
        open={bulkSetBPModalOpen}
        setOpen={setBulkSetBPModalOpen}
        selected={selected}
        refetch={fetchClaimsWithCurrentFilters}
      />
      <BulkSetSFModal
        open={bulkSetSFModalOpen}
        setOpen={setBulkSetSFModalOpen}
        selected={selected}
        refetch={fetchClaimsWithCurrentFilters}
      />
      {invoiceClaim && (
        <SendInvoiceDialog
          claim={invoiceClaim}
          onClose={() => setInvoiceClaim(null)}
          onSent={() => {
            setInvoiceClaim(null);
            void fetchClaimsWithCurrentFilters();
          }}
        />
      )}
      {nioInvoiceClaimIds && (
        <NioInvoiceDialog
          claimIds={nioInvoiceClaimIds}
          onClose={() => setNioInvoiceClaimIds(null)}
          onCreated={() => {
            setNioInvoiceClaimIds(null);
            void fetchClaimsWithCurrentFilters();
          }}
        />
      )}
    </Box>
  );
}

const defaultClaimStatusValues = {
  arStage: '',
  adjudicationStatus: '',
  insuranceArStatus: '',
  insurancePaidStatus: '',
  patientArStatus: '',
  patientPaidStatus: '',
  nonInsuranceArStatus: '',
  nonInsurancePaidStatus: '',
};

function BulkUpdateStatusModal({
  open,
  setOpen,
  selected,
  refetch,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  selected: DataTableRowId[];
  refetch: () => Promise<void>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();
  const [value, setValue] = useState<ClaimStatusValues>(defaultClaimStatusValues);
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    setValue(defaultClaimStatusValues);
  }, [open]);
  const onChange = useCallback(
    (changedField: ClaimStatusFieldKey, changedValue: string) => {
      console.log(changedField, changedValue);
      setValue({ ...value, [changedField]: changedValue });
    },
    [value]
  );
  const handleSubmit = useCallback(async (): Promise<void> => {
    if (!oystehrZambda || selected.length === 0) return;
    setSubmitting(true);
    try {
      await Promise.all(
        selected.map(async (selectedClaimId) => {
          for (const [field, fieldValue] of Object.entries(value)) {
            if (fieldValue) {
              await oystehrZambda.zambda.execute({
                id: 'set-billing-claim-status',
                claimId: String(selectedClaimId),
                field,
                value: fieldValue || null,
              });
            }
          }
        })
      );
      void refetch();
      enqueueSnackbar(`Status updated for selected claims.`, { variant: 'success' });
      setOpen(false);
    } catch (err) {
      if (err instanceof Error) {
        enqueueSnackbar(`Failed to update status for selected claims: ${err.message}.`, { variant: 'error' });
      } else {
        enqueueSnackbar(`Failed to update status for selected claims: ${JSON.stringify(err)}.`, { variant: 'error' });
      }
    } finally {
      setSubmitting(false);
    }
  }, [oystehrZambda, selected, refetch, setOpen, value]);
  return (
    <ConfirmDialog
      open={open}
      title="Update status for claims"
      confirmLabel="Update status"
      loading={submitting}
      onConfirm={() => void handleSubmit()}
      onCancel={() => setOpen(false)}
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr', gap: 2.25, maxWidth: 680 }}>
        <ClaimStatusFields values={value} onChange={onChange} title="Claim Status" />
      </Box>
    </ConfirmDialog>
  );
}

function BulkSetRPModal({
  open,
  setOpen,
  selected,
  refetch,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  selected: DataTableRowId[];
  refetch: () => Promise<void>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();
  const [value, setValue] = useState<BillingProviderOption | null>(null);
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    setValue(null);
  }, [open]);
  const { options, search: searchProviders } = useProviderOptionsSearch('rendering');
  const handleSubmit = useCallback(async (): Promise<void> => {
    if (!oystehrZambda || selected.length === 0 || !value) return;
    setSubmitting(true);
    try {
      await Promise.all(
        selected.map((selectedClaimId) => {
          return updateBillingResource(oystehrZambda, {
            resourceType: 'Claim',
            resourceId: String(selectedClaimId),
            claimId: String(selectedClaimId),
            fields: {
              renderingProvider: {
                id: value.id,
                type: value.kind === 'organization' ? 'Organization' : 'Practitioner',
              },
            },
          } as UpdateBillingResourceInput);
        })
      );
      void refetch();
      enqueueSnackbar(`Rendering provider set to ${value.name} for selected claims.`, { variant: 'success' });
      setOpen(false);
    } catch (err) {
      if (err instanceof Error) {
        enqueueSnackbar(`Failed to update rendering provider for selected claims: ${err.message}.`, {
          variant: 'error',
        });
      } else {
        enqueueSnackbar(`Failed to update rendering provider for selected claims: ${JSON.stringify(err)}.`, {
          variant: 'error',
        });
      }
    } finally {
      setSubmitting(false);
    }
  }, [oystehrZambda, selected, value, refetch, setOpen]);
  return (
    <ConfirmDialog
      open={open}
      title="Set rendering provider for claims"
      confirmLabel="Set rendering provider"
      loading={submitting}
      onConfirm={() => void handleSubmit()}
      onCancel={() => setOpen(false)}
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr', gap: 2.25, maxWidth: 680 }}>
        Select a rendering provider for {selected.length} selected claims.
        <Autocomplete
          size="small"
          options={options}
          value={value}
          onChange={(_, v) => setValue(v)}
          onInputChange={(_, val, reason) => {
            if (reason === 'input') searchProviders(val || undefined);
          }}
          onOpen={() => searchProviders()}
          filterOptions={(x) => x}
          getOptionLabel={(o) => o.name}
          renderOption={(props, o) => (
            <Box component="li" {...props} key={o.id}>
              <Box>
                <Typography variant="body2" fontWeight={500}>
                  {o.name}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  NPI: {o.npi} | TIN: {o.taxId}
                </Typography>
              </Box>
            </Box>
          )}
          renderInput={(p) => <TextField {...p} size="small" label={'Choose rendering provider'} />}
          isOptionEqualToValue={(o, v) => o.id === v.id}
          sx={{ maxWidth: 480 }}
        />
      </Box>
    </ConfirmDialog>
  );
}

function BulkSetBPModal({
  open,
  setOpen,
  selected,
  refetch,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  selected: DataTableRowId[];
  refetch: () => Promise<void>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();
  const [value, setValue] = useState<BillingProviderOption | null>(null);
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    setValue(null);
  }, [open]);
  const { options, search: searchProviders } = useProviderOptionsSearch('billing');
  const handleSubmit = useCallback(async (): Promise<void> => {
    if (!oystehrZambda || selected.length === 0 || !value) return;
    setSubmitting(true);
    try {
      await Promise.all(
        selected.map((selectedClaimId) => {
          return updateBillingResource(oystehrZambda, {
            resourceType: 'Claim',
            resourceId: String(selectedClaimId),
            claimId: String(selectedClaimId),
            fields: {
              billingProvider: {
                id: value.id,
                type: value.kind === 'organization' ? 'Organization' : 'Practitioner',
              },
            },
          } as UpdateBillingResourceInput);
        })
      );
      void refetch();
      enqueueSnackbar(`Billing provider set to ${value.name} for selected claims.`, { variant: 'success' });
      setOpen(false);
    } catch (err) {
      if (err instanceof Error) {
        enqueueSnackbar(`Failed to update billing provider for selected claims: ${err.message}.`, {
          variant: 'error',
        });
      } else {
        enqueueSnackbar(`Failed to update billing provider for selected claims: ${JSON.stringify(err)}.`, {
          variant: 'error',
        });
      }
    } finally {
      setSubmitting(false);
    }
  }, [oystehrZambda, selected, value, refetch, setOpen]);
  return (
    <ConfirmDialog
      open={open}
      title="Set billing provider for claims"
      confirmLabel="Set billing provider"
      loading={submitting}
      onConfirm={() => void handleSubmit()}
      onCancel={() => setOpen(false)}
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr', gap: 2.25, maxWidth: 680 }}>
        Select a billing provider for {selected.length} selected claims.
        <Autocomplete
          size="small"
          options={options}
          value={value}
          onChange={(_, v) => setValue(v)}
          onInputChange={(_, val, reason) => {
            if (reason === 'input') searchProviders(val || undefined);
          }}
          onOpen={() => searchProviders()}
          filterOptions={(x) => x}
          getOptionLabel={(o) => o.name}
          renderOption={(props, o) => (
            <Box component="li" {...props} key={o.id}>
              <Box>
                <Typography variant="body2" fontWeight={500}>
                  {o.name}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  NPI: {o.npi} | TIN: {o.taxId}
                </Typography>
              </Box>
            </Box>
          )}
          renderInput={(p) => <TextField {...p} size="small" label={'Choose billing provider'} />}
          isOptionEqualToValue={(o, v) => o.id === v.id}
          sx={{ maxWidth: 480 }}
        />
      </Box>
    </ConfirmDialog>
  );
}

function BulkSetSFModal({
  open,
  setOpen,
  selected,
  refetch,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  selected: DataTableRowId[];
  refetch: () => Promise<void>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();
  const [value, setValue] = useState<ServiceFacilityItem | null>(null);
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    setValue(null);
  }, [open]);
  const { options, search: searchServiceFacilities } = useFacilityOptionsSearch();
  const handleSubmit = useCallback(async (): Promise<void> => {
    if (!oystehrZambda || selected.length === 0 || !value) return;
    setSubmitting(true);
    try {
      await Promise.all(
        selected.map((selectedClaimId) => {
          return updateBillingResource(oystehrZambda, {
            resourceType: 'Claim',
            resourceId: String(selectedClaimId),
            claimId: String(selectedClaimId),
            fields: {
              facilityId: value.id,
            },
          } as UpdateBillingResourceInput);
        })
      );
      void refetch();
      enqueueSnackbar(`Service facility set to ${value.name} for selected claims.`, { variant: 'success' });
      setOpen(false);
    } catch (err) {
      if (err instanceof Error) {
        enqueueSnackbar(`Failed to update service facility for selected claims: ${err.message}.`, {
          variant: 'error',
        });
      } else {
        enqueueSnackbar(`Failed to update service facility for selected claims: ${JSON.stringify(err)}.`, {
          variant: 'error',
        });
      }
    } finally {
      setSubmitting(false);
    }
  }, [oystehrZambda, selected, value, refetch, setOpen]);
  return (
    <ConfirmDialog
      open={open}
      title="Set service facility for claims"
      confirmLabel="Set service facility"
      loading={submitting}
      onConfirm={() => void handleSubmit()}
      onCancel={() => setOpen(false)}
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr', gap: 2.25, maxWidth: 680 }}>
        Select a service facility for {selected.length} selected claims.
        <Autocomplete
          size="small"
          options={options}
          value={value}
          onChange={(_, v) => setValue(v)}
          onInputChange={(_, val, reason) => {
            if (reason === 'input') searchServiceFacilities(val || undefined);
          }}
          onOpen={() => searchServiceFacilities()}
          filterOptions={(x) => x}
          getOptionLabel={(o) => o.name}
          renderOption={(props, o) => (
            <Box component="li" {...props} key={o.id}>
              <Box>
                <Typography variant="body2" fontWeight={500}>
                  {o.name}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  NPI: {o.npi} | {formatFacilityAddress(o)}
                </Typography>
              </Box>
            </Box>
          )}
          renderInput={(p) => <TextField {...p} size="small" label={'Choose facility'} />}
          isOptionEqualToValue={(o, v) => o.id === v.id}
          sx={{ maxWidth: 480 }}
        />
      </Box>
    </ConfirmDialog>
  );
}
