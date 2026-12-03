import {
  Clear as ClearIcon,
  EditNote as EditNoteIcon,
  KeyboardArrowDown as KeyboardArrowDownIcon,
  NoteAddOutlined as NoteAddIcon,
  Search as SearchIcon,
} from '@mui/icons-material';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  FormControl,
  InputAdornment,
  InputLabel,
  Menu,
  MenuItem,
  Select,
  TextField,
  Typography,
} from '@mui/material';
import { DataGridPro, GridColDef, GridPaginationModel, GridRowSelectionModel } from '@mui/x-data-grid-pro';
import { ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import { ClaimsQueueItemStatuses } from 'utils/lib/types/api/rcm-claims/claim.types';
import { ERA_SOURCE, EraStatus } from 'utils/lib/types/data/billing/billing.constants';
import { ClaimTagMatch, SearchErasInput } from 'utils/lib/types/data/billing/billing.schemas';
import { BillingPatientOption, BillingPayerOption, EraListItem } from 'utils/lib/types/data/billing/billing.types';
import { formatAntCaseString } from 'utils/lib/types/data/billing/claim-status';
import { ERA_SOURCE_LABELS } from 'utils/lib/types/data/billing/era';
import { formatCurrency } from 'utils/lib/utils/convert';
import { searchBillingEras, searchBillingTags, tagBillingEra } from '../api/api';
import { AddMenuButton } from '../components/AddMenuButton';
import { dataGridSlots, dataGridSx } from '../components/BillingDataGrid';
import { BulkTagAction, BulkTagDialog } from '../components/BulkTagDialog';
import { ClaimTagFilter } from '../components/ClaimTagFilter';
import { DateRangeInput } from '../components/DateInput';
import { ImportEraDialog } from '../components/ImportEraDialog';
import { usePayerSearch } from '../components/PayerSelect';
import { useApiClients } from '../hooks/useAppClients';
import { useDebounce } from '../hooks/useDebounce';

type Filters = Omit<SearchErasInput, 'offset' | 'pageSize'>;

const claimsMatchedLabel = (row: EraListItem): string =>
  row.claimCount === 0 ? 'No claims' : `${row.matchedCount}/${row.claimCount} matched`;

const columns: GridColDef<EraListItem>[] = [
  { field: 'checkNumber', headerName: 'Check No.', width: 170 },
  { field: 'paymentDate', headerName: 'Check Date', width: 120 },
  {
    field: 'paymentAmount',
    headerName: 'Amount',
    width: 120,
    align: 'right',
    headerAlign: 'right',
    valueFormatter: (value: number) => formatCurrency(value),
  },
  { field: 'payerName', headerName: 'Payer', flex: 1, minWidth: 200 },
  {
    field: 'billingProviderName',
    headerName: 'Billing Provider',
    flex: 1,
    minWidth: 180,
    valueFormatter: (value: string) => value || '-',
  },
  {
    field: 'source',
    headerName: 'Source',
    width: 170,
    valueGetter: (_value: unknown, row: EraListItem) => ERA_SOURCE_LABELS[row.source] ?? row.source,
    display: 'flex',
    renderCell: ({ row }) => (
      <Chip
        label={ERA_SOURCE_LABELS[row.source] ?? row.source}
        color={row.source === ERA_SOURCE.clearingHouse ? 'default' : 'primary'}
        variant="outlined"
        size="small"
        sx={{ borderRadius: '4px', fontSize: 12 }}
      />
    ),
  },
  {
    field: 'claimCount',
    headerName: 'Claims',
    width: 140,
    align: 'right',
    headerAlign: 'right',
    valueGetter: (_value: unknown, row: EraListItem) => claimsMatchedLabel(row),
    display: 'flex',
    renderCell: ({ row }) => (
      <Typography
        variant="body2"
        color={row.matchedCount < row.claimCount ? 'error.main' : row.claimCount === 0 ? 'text.secondary' : undefined}
      >
        {claimsMatchedLabel(row)}
      </Typography>
    ),
  },
  {
    field: 'tags',
    headerName: 'Tags',
    flex: 1,
    minWidth: 160,
    sortable: false,
    valueGetter: (_value: unknown, row: EraListItem) => row.tags.join('; '),
    display: 'flex',
    renderCell: ({ row }) => (
      <Box sx={{ display: 'flex', gap: 0.5, overflow: 'hidden' }}>
        {row.tags.map((tag) => (
          <Chip key={tag} label={tag} size="small" sx={{ borderRadius: '4px', fontSize: 12 }} />
        ))}
      </Box>
    ),
  },
];

export default function ERAList(): ReactElement {
  const navigate = useNavigate();
  const { oystehrZambda } = useApiClients();

  const [eras, setEras] = useState<EraListItem[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paginationModel, setPaginationModel] = useState<GridPaginationModel>({ page: 0, pageSize: 25 });
  const [showImportDialog, setShowImportDialog] = useState(false);

  // ERA-level filters
  const [status, setStatus] = useState<EraStatus>('active');
  const [checkNumber, setCheckNumber] = useState('');
  const [eraDateFrom, setEraDateFrom] = useState('');
  const [eraDateTo, setEraDateTo] = useState('');
  const [selectedPayer, setSelectedPayer] = useState<BillingPayerOption | null>(null);
  const { options: payerOptions, search: searchPayers } = usePayerSearch();
  const [matchingStatus, setMatchingStatus] = useState('');
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [excludeTagFilter, setExcludeTagFilter] = useState<string[]>([]);
  const [tagMatch, setTagMatch] = useState<ClaimTagMatch>('any');
  // ERAs take user-defined tags only
  const [tagOptions, setTagOptions] = useState<string[]>([]);

  const [selected, setSelected] = useState<GridRowSelectionModel>([]);
  const [actionsAnchorEl, setActionsAnchorEl] = useState<HTMLElement | null>(null);
  const [bulkTagOpen, setBulkTagOpen] = useState(false);
  const [bulkTagAction, setBulkTagAction] = useState<BulkTagAction>('add');

  // Claim-level filters
  const [searchText, setSearchText] = useState('');
  const [claimStatus, setClaimStatus] = useState('');
  const [dosFrom, setDosFrom] = useState('');
  const [dosTo, setDosTo] = useState('');
  const [selectedPatient, setSelectedPatient] = useState<BillingPatientOption | null>(null);

  const { debounce, clear } = useDebounce();
  const latestRequest = useRef(0);

  const fetchEras = useCallback(
    async (filters: Filters, pagination: GridPaginationModel): Promise<void> => {
      if (!oystehrZambda) return;
      clear();
      const requestId = ++latestRequest.current;
      setLoading(true);
      setError(null);
      try {
        const params: SearchErasInput = {
          status: filters.status ?? 'active',
          pageSize: pagination.pageSize,
          offset: pagination.page * pagination.pageSize,
        };
        if (filters.checkNumber) params.checkNumber = filters.checkNumber;
        if (filters.eraDateFrom) params.eraDateFrom = filters.eraDateFrom;
        if (filters.eraDateTo) params.eraDateTo = filters.eraDateTo;
        if (filters.payerId) params.payerId = filters.payerId;
        if (filters.matchingStatus) params.matchingStatus = filters.matchingStatus;
        if (filters.tag?.length) params.tag = filters.tag;
        if (filters.tag?.length && filters.tagMatch === 'all') params.tagMatch = 'all';
        if (filters.excludeTag?.length) params.excludeTag = filters.excludeTag;
        if (filters.searchText) params.searchText = filters.searchText;
        if (filters.claimStatus) params.claimStatus = filters.claimStatus;
        if (filters.dosFrom) params.dosFrom = filters.dosFrom;
        if (filters.dosTo) params.dosTo = filters.dosTo;
        if (filters.patientId) params.patientId = filters.patientId;
        const data = await searchBillingEras(oystehrZambda, params);
        if (requestId !== latestRequest.current) return;
        setEras(data.eras ?? []);
        setTotalRows(data.total ?? 0);
      } catch (err) {
        if (requestId === latestRequest.current) {
          setError(getApiError({ error: err, defaultError: 'Failed to load ERAs' }));
        }
      } finally {
        if (requestId === latestRequest.current) setLoading(false);
      }
    },
    [oystehrZambda, clear]
  );

  const initialLoadDone = useRef(false);
  useEffect(() => {
    if (!oystehrZambda || initialLoadDone.current) return;
    initialLoadDone.current = true;
    void fetchEras({}, paginationModel);
  }, [oystehrZambda, fetchEras, paginationModel]);

  const tagsLoaded = useRef(false);
  useEffect(() => {
    if (!oystehrZambda || tagsLoaded.current) return;
    tagsLoaded.current = true;
    searchBillingTags(oystehrZambda)
      .then((res) => setTagOptions((res.tags ?? []).filter((tag) => !tag.isSystemTag).map((tag) => tag.name)))
      .catch((err) => {
        console.error('Failed to load tags:', err);
        setTagOptions([]);
      });
  }, [oystehrZambda]);

  const currentFilters = useCallback(
    (overrides?: Filters): Filters => ({
      status: overrides?.status ?? status,
      checkNumber: overrides?.checkNumber ?? checkNumber,
      eraDateFrom: overrides?.eraDateFrom ?? eraDateFrom,
      eraDateTo: overrides?.eraDateTo ?? eraDateTo,
      payerId: overrides?.payerId ?? selectedPayer?.payerId,
      matchingStatus: overrides?.matchingStatus ?? matchingStatus,
      tag: overrides?.tag ?? tagFilter,
      tagMatch: overrides?.tagMatch ?? tagMatch,
      excludeTag: overrides?.excludeTag ?? excludeTagFilter,
      searchText: overrides?.searchText ?? searchText,
      claimStatus: overrides?.claimStatus ?? claimStatus,
      dosFrom: overrides?.dosFrom ?? dosFrom,
      dosTo: overrides?.dosTo ?? dosTo,
      patientId: overrides?.patientId ?? selectedPatient?.id,
    }),
    [
      status,
      checkNumber,
      eraDateFrom,
      eraDateTo,
      selectedPayer,
      matchingStatus,
      tagFilter,
      tagMatch,
      excludeTagFilter,
      searchText,
      claimStatus,
      dosFrom,
      dosTo,
      selectedPatient,
    ]
  );

  const applyFilters = useCallback(
    (overrides?: Filters): void => {
      setPaginationModel((prev) => ({ ...prev, page: 0 }));
      void fetchEras(currentFilters(overrides), { ...paginationModel, page: 0 });
    },
    [fetchEras, currentFilters, paginationModel]
  );

  // the tags on the selected ERAs, for bulk removal; selection covers only the visible page
  const selectedEraTags = useMemo(() => {
    const ids = new Set(selected.map(String));
    return [...new Set(eras.filter((row) => ids.has(row.id)).flatMap((row) => row.tags))];
  }, [eras, selected]);

  const tagEra = useCallback(
    async (eraId: string, action: BulkTagAction, tagName: string): Promise<unknown> => {
      if (!oystehrZambda) return;
      return tagBillingEra(oystehrZambda, { eraId, action, tagName });
    },
    [oystehrZambda]
  );

  const handlePaginationChange = (model: GridPaginationModel): void => {
    setPaginationModel(model);
    void fetchEras(currentFilters(), model);
  };

  const handleDebouncedFilter =
    (setter: (v: string) => void, key: keyof Filters) =>
    (value: string): void => {
      setter(value);
      debounce(() => applyFilters({ [key]: value }));
    };

  const clearFilters = (): void => {
    setStatus('active');
    setCheckNumber('');
    setEraDateFrom('');
    setEraDateTo('');
    setSelectedPayer(null);
    setTagFilter([]);
    setExcludeTagFilter([]);
    setTagMatch('any');
    setSearchText('');
    setClaimStatus('');
    setDosFrom('');
    setDosTo('');
    setSelectedPatient(null);
    const resetPage = { ...paginationModel, page: 0 };
    setPaginationModel(resetPage);
    void fetchEras({}, resetPage);
  };

  const hasFilters =
    status !== 'active' ||
    checkNumber ||
    eraDateFrom ||
    eraDateTo ||
    selectedPayer ||
    matchingStatus ||
    tagFilter.length ||
    excludeTagFilter.length ||
    searchText ||
    claimStatus ||
    dosFrom ||
    dosTo ||
    selectedPatient;

  return (
    <Box sx={{ p: 0 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 3 }}>
        <Typography variant="h4" color="primary.dark" fontWeight={600}>
          ERAs
        </Typography>
        <Box sx={{ display: 'flex', gap: 1, flexShrink: 0 }}>
          {selected.length > 0 && (
            <>
              <Button
                variant="outlined"
                onClick={(event) => setActionsAnchorEl(event.currentTarget)}
                endIcon={<KeyboardArrowDownIcon />}
              >
                Actions
              </Button>
              <Menu anchorEl={actionsAnchorEl} open={!!actionsAnchorEl} onClose={() => setActionsAnchorEl(null)}>
                <MenuItem
                  onClick={() => {
                    setBulkTagAction('add');
                    setBulkTagOpen(true);
                    setActionsAnchorEl(null);
                  }}
                  disableRipple
                >
                  Add tag
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    setBulkTagAction('remove');
                    setBulkTagOpen(true);
                    setActionsAnchorEl(null);
                  }}
                  disableRipple
                >
                  Remove tag
                </MenuItem>
              </Menu>
            </>
          )}
          <AddMenuButton
            options={[
              {
                label: 'Import 835',
                description: 'Paste an ERA in X12 format',
                icon: <NoteAddIcon fontSize="small" />,
                onSelect: () => setShowImportDialog(true),
              },
              {
                label: 'Enter Manually',
                description: 'Key in a paper or PDF remit',
                icon: <EditNoteIcon fontSize="small" />,
                onSelect: () => navigate('/eras/new'),
              },
            ]}
          />
        </Box>
      </Box>

      <TextField
        fullWidth
        size="small"
        placeholder="Search by patient name or PCN..."
        value={searchText}
        onChange={(e) => handleDebouncedFilter(setSearchText, 'searchText')(e.target.value)}
        InputProps={{
          startAdornment: (
            <InputAdornment position="start">
              <SearchIcon fontSize="small" color="action" />
            </InputAdornment>
          ),
        }}
        sx={{ mb: 2 }}
      />

      <Typography variant="caption" color="text.secondary" fontWeight={600} sx={{ mb: 0.5, display: 'block' }}>
        ERA Filters
      </Typography>
      <Box sx={{ display: 'flex', gap: 2, mb: 2, flexWrap: 'wrap', alignItems: 'center' }}>
        <FormControl size="small" sx={{ minWidth: 140 }}>
          <InputLabel id="era-status-label">ERA Status</InputLabel>
          <Select
            labelId="era-status-label"
            value={status}
            label="ERA Status"
            onChange={(e) => {
              const value = e.target.value as EraStatus;
              setStatus(value);
              applyFilters({ status: value });
            }}
          >
            <MenuItem value="active">Active</MenuItem>
            <MenuItem value="voided">Voided</MenuItem>
          </Select>
        </FormControl>
        <TextField
          size="small"
          label="Check Number"
          value={checkNumber}
          onChange={(e) => handleDebouncedFilter(setCheckNumber, 'checkNumber')(e.target.value)}
          sx={{ minWidth: 140 }}
        />
        <Autocomplete
          size="small"
          options={payerOptions}
          getOptionLabel={(o) => o.name}
          onInputChange={(_, value, reason) => {
            if (reason === 'input') searchPayers(value);
          }}
          onOpen={() => searchPayers('')}
          filterOptions={(x) => x}
          value={selectedPayer}
          onChange={(_, v) => {
            setSelectedPayer(v);
            applyFilters({ payerId: v?.payerId ?? '' });
          }}
          renderInput={(params) => <TextField {...params} label="Payer" />}
          isOptionEqualToValue={(o, v) => o.id === v.id}
          sx={{ minWidth: 200 }}
        />
        <FormControl size="small" sx={{ minWidth: 200 }}>
          <InputLabel>Matching Status</InputLabel>
          <Select
            value={matchingStatus}
            label="Matching Status"
            onChange={(e) => {
              setMatchingStatus(e.target.value);
              applyFilters({ matchingStatus: e.target.value });
            }}
          >
            <MenuItem value="">All</MenuItem>
            <MenuItem value="anyUnmatched">Any Unmatched</MenuItem>
          </Select>
        </FormControl>
        <ClaimTagFilter
          options={tagOptions}
          value={{ include: tagFilter, exclude: excludeTagFilter, match: tagMatch }}
          disabled={tagOptions.length === 0 && !tagFilter.length && !excludeTagFilter.length}
          onChange={({ include, exclude, match }) => {
            setTagFilter(include);
            setExcludeTagFilter(exclude);
            setTagMatch(match);
            applyFilters({ tag: include, excludeTag: exclude, tagMatch: match });
          }}
        />
        <DateRangeInput
          label="ERA Date"
          valueFrom={eraDateFrom}
          valueTo={eraDateTo}
          onChange={(from, to) => {
            setEraDateFrom(from);
            setEraDateTo(to);
            applyFilters({
              eraDateFrom: from,
              eraDateTo: to,
            });
          }}
        />
      </Box>

      <Typography variant="caption" color="text.secondary" fontWeight={600} sx={{ mb: 0.5, display: 'block' }}>
        Claim Filters (matched ERAs only)
      </Typography>
      <Box sx={{ display: 'flex', gap: 2, mb: 2, flexWrap: 'wrap', alignItems: 'center' }}>
        <FormControl size="small" sx={{ minWidth: 160 }}>
          <InputLabel>Claim Status</InputLabel>
          <Select
            value={claimStatus}
            label="Claim Status"
            onChange={(e) => {
              setClaimStatus(e.target.value);
              applyFilters({ claimStatus: e.target.value });
            }}
          >
            <MenuItem value="">All</MenuItem>
            {ClaimsQueueItemStatuses.map((s) => (
              <MenuItem key={s} value={s}>
                {formatAntCaseString(s)}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        <DateRangeInput
          label="Service Date"
          valueFrom={dosFrom}
          valueTo={dosTo}
          onChange={(from, to) => {
            setDosFrom(from);
            setDosTo(to);
            applyFilters({
              dosFrom: from,
              dosTo: to,
            });
          }}
        />

        {hasFilters && (
          <Button variant="text" size="small" startIcon={<ClearIcon />} onClick={clearFilters}>
            Clear filters
          </Button>
        )}
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <DataGridPro
        rows={eras}
        columns={columns}
        loading={loading}
        rowCount={totalRows}
        paginationMode="server"
        paginationModel={paginationModel}
        onPaginationModelChange={handlePaginationChange}
        onRowClick={(params) => navigate(`/eras/${params.id}`)}
        disableRowSelectionOnClick
        checkboxSelection
        checkboxSelectionVisibleOnly
        rowSelectionModel={selected}
        onRowSelectionModelChange={setSelected}
        disableColumnMenu
        pageSizeOptions={[25, 50, 100]}
        slots={dataGridSlots({ showCsvExport: true, csvFileName: 'eras' })}
        pagination={true}
        sx={{ ...dataGridSx, height: 'calc(100vh - 430px)' }}
      />
      <BulkTagDialog
        open={bulkTagOpen}
        setOpen={setBulkTagOpen}
        action={bulkTagAction}
        ids={selected.map(String)}
        appliedTags={selectedEraTags}
        recordLabel="ERAs"
        tagRecord={tagEra}
        refetch={() => fetchEras(currentFilters(), paginationModel)}
        includeSystemTags={false}
      />
      {showImportDialog && (
        <ImportEraDialog
          onClose={() => {
            setShowImportDialog(false);
            void fetchEras(currentFilters(), paginationModel);
          }}
        />
      )}
    </Box>
  );
}
