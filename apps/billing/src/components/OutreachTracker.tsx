import {
  Clear as ClearIcon,
  EmailOutlined as EmailIcon,
  Refresh as RefreshIcon,
  Search as SearchIcon,
  SmsOutlined as SmsIcon,
} from '@mui/icons-material';
import { Alert, Box, Button, Chip, IconButton, InputAdornment, Link, Stack, TextField, Tooltip } from '@mui/material';
import { DataGridPro, GridColDef } from '@mui/x-data-grid-pro';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import {
  ACTION_TYPE_LABELS,
  MEDIUM_LABELS,
  OUTREACH_TASK_STATUS_LABELS,
  TRIGGER_EVENT_LABELS,
} from 'utils/lib/helpers/rcm/scheduled-outreach-config';
import { otherColors } from 'utils/lib/theme/billing-palette';
import {
  BILLING_PATIENT_MESSAGE_MEDIUMS,
  BillingPatientMessageMedium,
} from 'utils/lib/types/api/billing-patient-messages.types';
import {
  ActionType,
  INVOICE_OUTREACH_TRIGGER_EVENTS,
  NotificationMedium,
  TriggerEvent,
} from 'utils/lib/types/api/scheduled-outreach.types';
import { BillingOutreachTask } from 'utils/lib/types/data/billing/billing.types';
import { formatCurrency } from 'utils/lib/utils/convert';
import { cancelOutreachTask, listOutreachTasks, retryOutreachTask } from '../api/api';
import { useApiClients } from '../hooks/useAppClients';
import { useDebounce } from '../hooks/useDebounce';
import { formatDate, formatDateTime } from '../utils/format';
import { dataGridSlots, dataGridSx } from './BillingDataGrid';
import { DateRangeInput } from './DateInput';
import { InvoiceStatusChip } from './InvoiceStatusChip';
import { MultiSelectFilter } from './MultiSelectFilter';
import { OutreachActionChip } from './OutreachActionChip';
import { OutreachHistoryDialog, OutreachHistoryDialogProps } from './OutreachHistoryDialog';
import { OutreachStatusChip } from './OutreachStatusChip';
import { OutreachStatusTooltip } from './OutreachStatusTooltip';

const ALL_STATUSES = Object.keys(OUTREACH_TASK_STATUS_LABELS).join(',');
const STATUS_OPTIONS = Object.entries(OUTREACH_TASK_STATUS_LABELS).map(([value, label]) => ({ value, label }));
const ACTION_OPTIONS = (Object.keys(ACTION_TYPE_LABELS) as ActionType[]).map((value) => ({
  value,
  label: ACTION_TYPE_LABELS[value],
}));
const TRIGGER_OPTIONS = INVOICE_OUTREACH_TRIGGER_EVENTS.map((value) => ({ value, label: TRIGGER_EVENT_LABELS[value] }));
const HISTORY_ICONS: Record<BillingPatientMessageMedium, typeof SmsIcon> = { sms: SmsIcon, email: EmailIcon };

// An empty list or date means that filter is off.
interface Filters {
  statuses: string[];
  actionTypes: ActionType[];
  triggerEvents: TriggerEvent[];
  dueFrom: string;
  dueTo: string;
  createdFrom: string;
  createdTo: string;
}

const NO_FILTERS: Filters = {
  statuses: [],
  actionTypes: [],
  triggerEvents: [],
  dueFrom: '',
  dueTo: '',
  createdFrom: '',
  createdTo: '',
};

const dayBound = (date: string, edge: 'startOf' | 'endOf'): string | undefined =>
  (date && DateTime.fromISO(date)[edge]('day').toISO()) || undefined;

function isOverdue(task: BillingOutreachTask): boolean {
  if (task.status === 'completed' || task.status === 'cancelled' || !task.dueDateTime) return false;
  return DateTime.fromISO(task.dueDateTime) < DateTime.now();
}

function taskNote(task: BillingOutreachTask): string {
  const unsent = (task.notificationResults ?? [])
    .filter((result) => !result.success)
    .map((result) => `${result.medium}: ${result.error ?? 'not sent'}`);
  return [task.errorMessage ?? task.chargeResult?.error ?? task.cancellationReason, ...unsent]
    .filter(Boolean)
    .join('; ');
}

function actionLabel(task: BillingOutreachTask): string {
  const label = ACTION_TYPE_LABELS[task.actionType as ActionType] ?? task.actionType;
  if (task.actionType !== 'send-notification' || !task.mediums) return label;
  const mediums = task.mediums.split(',').map((medium) => MEDIUM_LABELS[medium as NotificationMedium] ?? medium);
  return `${label} (${mediums.join(', ')})`;
}

function InvoiceCell({ invoice }: { invoice: NonNullable<BillingOutreachTask['invoice']> }): ReactElement {
  const amount = formatCurrency(invoice.amount);
  return (
    <Tooltip
      title={
        <>
          <div>Issued {formatDate(invoice.issueDate)}</div>
          <div>Due {formatDate(invoice.dueDate)}</div>
          {invoice.claimId && <div>Opens claim {invoice.claimId}</div>}
        </>
      }
    >
      <Stack direction="row" spacing={1} alignItems="center">
        {invoice.claimId ? (
          <Link component={RouterLink} to={`/claims/${invoice.claimId}`} underline="hover">
            {amount}
          </Link>
        ) : (
          amount
        )}
        <InvoiceStatusChip status={invoice.status} />
      </Stack>
    </Tooltip>
  );
}

export function OutreachTracker(): ReactElement {
  const { oystehrZambda } = useApiClients();
  const { debounce, clear } = useDebounce();
  const [tasks, setTasks] = useState<BillingOutreachTask[]>([]);
  const [total, setTotal] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [searchText, setSearchText] = useState('');
  const [filters, setFilters] = useState(NO_FILTERS);
  const [paginationModel, setPaginationModel] = useState({ page: 0, pageSize: 25 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const [history, setHistory] = useState<Omit<OutreachHistoryDialogProps, 'onClose'> | null>(null);

  useEffect(() => {
    if (!oystehrZambda) return;
    let active = true;
    setLoading(true);
    setError(null);
    const { page, pageSize } = paginationModel;
    void listOutreachTasks(oystehrZambda, {
      status: filters.statuses.join(',') || ALL_STATUSES,
      actionType: filters.actionTypes.join(',') || undefined,
      triggerEvent: filters.triggerEvents.join(',') || undefined,
      dueDateFrom: dayBound(filters.dueFrom, 'startOf'),
      dueDateTo: dayBound(filters.dueTo, 'endOf'),
      createdFrom: dayBound(filters.createdFrom, 'startOf'),
      createdTo: dayBound(filters.createdTo, 'endOf'),
      searchText: searchText || undefined,
      offset: page * pageSize,
      pageSize,
    })
      .then((response) => {
        if (!active) return;
        setTasks(response.tasks);
        setTotal(response.totalCount);
      })
      .catch((err) => {
        if (!active) return;
        setError(getApiError({ error: err, defaultError: 'Failed to load outreach tasks' }));
        setTasks([]);
        setTotal(0);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [oystehrZambda, filters, searchText, paginationModel, reloads]);

  const toFirstPage = (): void => setPaginationModel((model) => ({ ...model, page: 0 }));

  const applyFilters = (changes: Partial<Filters>): void => {
    setFilters((current) => ({ ...current, ...changes }));
    toFirstPage();
  };

  const run = async (action: typeof retryOutreachTask, taskId: string, done: string): Promise<void> => {
    if (!oystehrZambda) return;
    setBusyTaskId(taskId);
    try {
      await action(oystehrZambda, { taskId });
      enqueueSnackbar(done, { variant: 'success' });
      setReloads((value) => value + 1);
    } catch (err) {
      enqueueSnackbar(getApiError({ error: err, defaultError: 'Failed to update the outreach task' }), {
        variant: 'error',
      });
    } finally {
      setBusyTaskId(null);
    }
  };

  const columns: GridColDef<BillingOutreachTask>[] = [
    {
      field: 'patientName',
      headerName: 'Patient',
      flex: 1,
      minWidth: 120,
      display: 'flex',
      renderCell: ({ row }) => (
        <Link component={RouterLink} to={`/patients/${row.patientId}`} underline="hover">
          {row.patientName}
        </Link>
      ),
    },
    {
      field: 'invoice',
      headerName: 'Invoice',
      width: 145,
      display: 'flex',
      renderCell: ({ row }) => row.invoice && <InvoiceCell invoice={row.invoice} />,
    },
    {
      field: 'actionType',
      headerName: 'Action',
      width: 240,
      display: 'flex',
      valueGetter: (_value, row) => actionLabel(row),
      renderCell: ({ row, value }) => <OutreachActionChip actionType={row.actionType} label={value} />,
    },
    {
      field: 'triggerEvent',
      headerName: 'Trigger',
      width: 140,
      valueFormatter: (value: TriggerEvent) => TRIGGER_EVENT_LABELS[value] ?? value,
    },
    {
      field: 'status',
      headerName: 'Status',
      width: 110,
      display: 'flex',
      renderCell: ({ row }) => (
        <OutreachStatusTooltip task={row}>
          <OutreachStatusChip status={row.status} />
        </OutreachStatusTooltip>
      ),
    },
    {
      field: 'dueDateTime',
      headerName: 'Scheduled for',
      width: 175,
      display: 'flex',
      valueFormatter: (value: string) => formatDateTime(value),
      renderCell: ({ row }) => (
        <Stack alignItems="flex-start" sx={{ lineHeight: '20px' }}>
          <span>{formatDateTime(row.dueDateTime)}</span>
          {isOverdue(row) && (
            <Chip
              label="Overdue"
              size="small"
              sx={{
                borderRadius: '4px',
                fontSize: 11,
                fontWeight: 600,
                height: 18,
                backgroundColor: otherColors.outreachErrorBg,
                color: otherColors.outreachErrorText,
              }}
            />
          )}
        </Stack>
      ),
    },
    {
      field: 'note',
      headerName: 'Note',
      flex: 1,
      minWidth: 120,
      valueGetter: (_value, row) => taskNote(row),
      display: 'flex',
      renderCell: ({ value }) => (
        <Tooltip title={value}>
          <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {value}
          </Box>
        </Tooltip>
      ),
    },
    {
      field: 'actions',
      headerName: '',
      width: 155,
      display: 'flex',
      renderCell: ({ row }) => (
        <Stack direction="row" spacing={0.5} alignItems="center">
          {BILLING_PATIENT_MESSAGE_MEDIUMS.map((medium) => {
            const used = row.mediums?.split(',').includes(medium) ?? false;
            const label = `${MEDIUM_LABELS[medium]} history`;
            const Icon = HISTORY_ICONS[medium];
            return (
              <Tooltip key={medium} title={used ? label : `${MEDIUM_LABELS[medium]} is not used by this task`}>
                <span>
                  <IconButton
                    size="small"
                    aria-label={label}
                    disabled={!used}
                    onClick={() => setHistory({ patientId: row.patientId, patientName: row.patientName, medium })}
                  >
                    <Icon fontSize="small" />
                  </IconButton>
                </span>
              </Tooltip>
            );
          })}
          {row.status === 'failed' ? (
            <Button
              size="small"
              variant="contained"
              disabled={busyTaskId === row.id}
              onClick={() => void run(retryOutreachTask, row.id, 'Outreach task will run again')}
            >
              Retry
            </Button>
          ) : row.status === 'draft' || row.status === 'requested' ? (
            <Button
              size="small"
              variant="outlined"
              disabled={busyTaskId === row.id}
              onClick={() => void run(cancelOutreachTask, row.id, 'Outreach task cancelled')}
            >
              Cancel
            </Button>
          ) : null}
        </Stack>
      ),
    },
  ];

  return (
    <Box>
      <TextField
        fullWidth
        size="small"
        placeholder="Search by patient name, patient ID or claim ID..."
        helperText="Names match from the start. Enter a full Billing patient ID or claim ID."
        value={searchInput}
        onChange={(event) => {
          const { value } = event.target;
          setSearchInput(value);
          debounce(() => {
            setSearchText(value.trim());
            toFirstPage();
          });
        }}
        InputProps={{
          startAdornment: (
            <InputAdornment position="start">
              <SearchIcon fontSize="small" color="action" />
            </InputAdornment>
          ),
        }}
        sx={{ mb: 2 }}
      />
      <Box sx={{ display: 'flex', gap: 2, mb: 2, flexWrap: 'wrap', alignItems: 'center' }}>
        <MultiSelectFilter
          label="Status"
          options={STATUS_OPTIONS}
          value={filters.statuses}
          minWidth={180}
          renderChip={(option, tagProps) => <OutreachStatusChip status={option.value} {...tagProps} />}
          onChange={(statuses) => applyFilters({ statuses })}
        />
        <MultiSelectFilter
          label="Action"
          options={ACTION_OPTIONS}
          value={filters.actionTypes}
          minWidth={230}
          maxWidth={340}
          renderChip={(option, tagProps) => (
            <OutreachActionChip actionType={option.value} label={option.label} {...tagProps} />
          )}
          onChange={(actionTypes) => applyFilters({ actionTypes })}
        />
        <MultiSelectFilter
          label="Trigger"
          options={TRIGGER_OPTIONS}
          value={filters.triggerEvents}
          minWidth={180}
          onChange={(triggerEvents) => applyFilters({ triggerEvents })}
        />
        <DateRangeInput
          label="Due Date"
          valueFrom={filters.dueFrom}
          valueTo={filters.dueTo}
          onChange={(dueFrom, dueTo) => applyFilters({ dueFrom, dueTo })}
        />
        <DateRangeInput
          label="Created Date"
          valueFrom={filters.createdFrom}
          valueTo={filters.createdTo}
          onChange={(createdFrom, createdTo) => applyFilters({ createdFrom, createdTo })}
        />
        {(searchInput || Object.values(filters).some((value) => value.length > 0)) && (
          <Button
            variant="text"
            size="small"
            startIcon={<ClearIcon />}
            onClick={() => {
              clear();
              setSearchInput('');
              setSearchText('');
              setFilters(NO_FILTERS);
              toFirstPage();
            }}
          >
            Clear filters
          </Button>
        )}
        <Button
          startIcon={<RefreshIcon />}
          disabled={loading}
          onClick={() => setReloads((value) => value + 1)}
          sx={{ ml: 'auto' }}
        >
          Refresh
        </Button>
      </Box>
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      <DataGridPro
        rows={tasks}
        columns={columns.map((column) => ({ ...column, sortable: false }))}
        loading={loading}
        rowCount={total}
        paginationMode="server"
        paginationModel={paginationModel}
        onPaginationModelChange={setPaginationModel}
        disableRowSelectionOnClick
        disableColumnMenu
        pinnedColumns={{ right: ['actions'] }}
        pageSizeOptions={[25, 50, 100]}
        slots={dataGridSlots()}
        pagination={true}
        sx={{ ...dataGridSx, '& .MuiDataGrid-row': { cursor: 'default' }, height: 'calc(100vh - 355px)' }}
      />
      {history && <OutreachHistoryDialog {...history} onClose={() => setHistory(null)} />}
    </Box>
  );
}
