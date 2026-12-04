import BlockIcon from '@mui/icons-material/Block';
import LocalPharmacyIcon from '@mui/icons-material/LocalPharmacy';
import ReplayIcon from '@mui/icons-material/Replay';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { Alert, Box, Button, Chip, CircularProgress, IconButton, Paper, Tooltip, Typography } from '@mui/material';
import { Stack } from '@mui/system';
import {
  DataGridPro,
  GRID_CHECKBOX_SELECTION_COL_DEF,
  GRID_DETAIL_PANEL_TOGGLE_COL_DEF,
  GridColDef,
  GridRowId,
  GridRowSelectionModel,
} from '@mui/x-data-grid-pro';
import { Practitioner } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { FC, useCallback, useMemo, useRef, useState } from 'react';
import { updateErxPrescription } from 'src/api/api';
import { MappedStatusChip } from 'src/components/MappedStatusChip';
import { useApiClients } from 'src/hooks/useAppClients';
import { isInPersonAppointment } from 'utils/lib/fhir/moduleIdentification';
import { getFullestAvailableName } from 'utils/lib/fhir/patient';
import { getAppointmentType } from 'utils/lib/helpers/helpers';
import { PrescribedMedicationDTO, PrescriptionStatementDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { UpdateErxPrescriptionInput } from 'utils/lib/types/api/erx.types';
import { formatDateToMDYWithTime } from 'utils/lib/utils/date';
import { medicationStatusMapper } from '../../../shared/components/plan-tab/ERxContainer';
import { useChartSection } from '../../../shared/hooks/useChartSection';
import { useGetAppointmentAccessibility } from '../../../shared/hooks/useGetAppointmentAccessibility';
import { useAppointmentData } from '../../../shared/stores/appointment/appointment.store';
import { CancelPrescriptionsDialog } from './CancelPrescriptionsDialog';
import {
  PrescriptionDetailsAndHistory,
  PrescriptionDetailsToggle,
  PrescriptionDetailsTooltip,
  PrescriptionVisit,
} from './PrescriptionHistory';
import { compoundDetailsText } from './prescriptionLines';
import { PrescriptionNote } from './PrescriptionNote';
import {
  isPrescriptionActionAvailable,
  NEVER_REACHED_PHARMACY,
  PrescriptionAction,
  prescriptionActionUnavailableText,
  prescriptionStatusView,
  prescriptionTakingView,
  STATEMENT_NOT_YET,
  SUPPLY_RAN_OUT,
  supplyEndsView,
} from './prescriptionStatus';
import { reorderPrescription } from './reorderPrescription.store';
import { SendToAnotherPharmacyDialog } from './SendToAnotherPharmacyDialog';

// The chips reuse the medication status colors.
const prescriptionChipMapper = {
  Sent: medicationStatusMapper.completed,
  Sending: medicationStatusMapper.active,
  'Cancel requested': medicationStatusMapper['entered-in-error'],
  Error: medicationStatusMapper.stopped,
  Cancelled: medicationStatusMapper.cancelled,
  Other: medicationStatusMapper.cancelled,
};
const takingChipColors = {
  Active: medicationStatusMapper.active,
  Inactive: { background: { primary: '#EEEEEE' }, color: { primary: '#616161' } },
};

// Colored on the button, so a disabled one still greys out.
const ROW_ACTIONS: {
  action: PrescriptionAction;
  label: string;
  icon: JSX.Element;
  color: 'secondary' | 'error';
}[] = [
  {
    action: 'sendToAnotherPharmacy',
    label: 'Send to another pharmacy',
    icon: <LocalPharmacyIcon fontSize="small" />,
    color: 'secondary',
  },
  { action: 'cancel', label: 'Cancel prescription', icon: <BlockIcon fontSize="small" />, color: 'error' },
];

/** A row's action buttons; one that doesn't apply to the row is disabled and says why. */
const PrescriptionActionButtons: FC<{
  prescription: PrescribedMedicationDTO;
  onAction: (action: PrescriptionAction) => void;
}> = ({ prescription, onAction }) => (
  <>
    {ROW_ACTIONS.map(({ action, label, icon, color }) => {
      const unavailable = prescriptionActionUnavailableText(action, [prescription]);
      return (
        <Tooltip key={action} title={unavailable ?? label} disableInteractive>
          <span>
            <IconButton
              aria-label={label}
              size="small"
              color={color}
              disabled={!!unavailable}
              onClick={() => onAction(action)}
            >
              {icon}
            </IconButton>
          </span>
        </Tooltip>
      );
    })}
  </>
);

/** Fills the order form with the prescription as it was sent, for the provider to check and send again. */
const ReorderButton: FC<{ prescription: PrescribedMedicationDTO; readOnly: boolean }> = ({
  prescription,
  readOnly,
}) => (
  <Tooltip title={readOnly ? 'The visit is signed' : 'Reorder'} disableInteractive>
    <span>
      <IconButton
        aria-label="Reorder"
        size="small"
        color="success"
        disabled={readOnly}
        onClick={() => reorderPrescription(prescription)}
      >
        <ReplayIcon fontSize="small" />
      </IconButton>
    </span>
  </Tooltip>
);

/** Active or Inactive, styled as the status chips; a click switches it. Disabled with why when it can't be. */
const TakingChip: FC<{ prescription: PrescribedMedicationDTO; onToggle: () => void }> = ({
  prescription,
  onToggle,
}) => {
  const { taking, unavailable } = prescriptionTakingView(prescription);
  const label = taking ? 'Active' : 'Inactive';
  const colors = takingChipColors[label];
  return (
    <Tooltip title={unavailable ?? `Mark ${taking ? 'inactive' : 'active'}`} disableInteractive>
      <span>
        <Chip
          size="small"
          label={
            <Stack component="span" direction="row" alignItems="center" gap="3px">
              {label}
              <SwapHorizIcon sx={{ fontSize: 14, opacity: 0.8 }} />
            </Stack>
          }
          disabled={!!unavailable}
          onClick={onToggle}
          sx={{
            borderRadius: '4px',
            fontWeight: 500,
            textTransform: 'uppercase',
            background: colors.background.primary,
            color: colors.color.primary,
            '&:hover, &:focus-visible': { background: colors.background.primary, filter: 'brightness(.95)' },
          }}
        />
      </span>
    </Tooltip>
  );
};

/** When the supply runs out; orange with a warning once it has and the patient is still marked as taking it. */
const SupplyEndsCell: FC<{ prescription: PrescribedMedicationDTO }> = ({ prescription }) => {
  const { date, tone, asNeeded, notDispensed } = supplyEndsView(prescription);
  if (!date) return <Typography color="text.secondary">—</Typography>;
  if (tone === 'ranOut') {
    return (
      <Tooltip title={SUPPLY_RAN_OUT} describeChild>
        <Stack direction="row" alignItems="center" gap={0.5} sx={{ color: 'warning.dark', fontWeight: 500 }}>
          <WarningAmberIcon fontSize="small" />
          <span>{date}</span>
        </Stack>
      </Tooltip>
    );
  }
  return (
    <Box sx={{ color: tone === 'quiet' ? 'text.secondary' : undefined }}>
      {date}
      {asNeeded && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          As needed
        </Typography>
      )}
      {notDispensed && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          Not dispensed
        </Typography>
      )}
    </Box>
  );
};

const isRowSelectable = (prescription: PrescribedMedicationDTO): boolean =>
  isPrescriptionActionAvailable('cancel', prescription) ||
  isPrescriptionActionAvailable('sendToAnotherPharmacy', prescription);

// "Last, First", or the one name on file without a stray comma.
const getPractitionerName = (practitioner?: Practitioner): string | undefined =>
  practitioner && getFullestAvailableName(practitioner, true);

// An open row and its details, tinted together.
const EXPANDED_BG = 'rgba(25,118,210,.08)';
const ROW_ACTIONS_CLASS = 'erx-row-actions';
// With nothing ticked, the bar's actions say so on hover.
const NOTHING_TICKED = 'Tick a prescription first';

export const PrescriptionTable: FC = () => {
  const { isLoading, isFetching, error, refetch, data: chartFields, setSectionData } = useChartSection('plan');
  const { appointment, encounter } = useAppointmentData();
  const { isAppointmentReadOnly } = useGetAppointmentAccessibility();
  const { oystehrZambda } = useApiClients();
  const userTimezone = DateTime.local().zoneName;
  // The visit on screen: date, type and reason, as the header shows them, linked to the visit.
  const visit = useMemo((): PrescriptionVisit | undefined => {
    if (!appointment?.id) return undefined;
    const start = formatDateToMDYWithTime(appointment.start, userTimezone)?.date;
    return {
      encounterId: encounter?.id,
      to: `${isInPersonAppointment(appointment) ? '/in-person' : '/telemed'}/${appointment.id}`,
      label: [start, getAppointmentType(appointment).type, appointment.description].filter(Boolean).join(' · '),
    };
  }, [appointment, encounter?.id, userTimezone]);
  // The Taking status a row was switched to, shown at once and kept until its last save settles.
  const [takingPicked, setTakingPicked] = useState<Record<string, PrescriptionStatementDTO['status']>>({});
  // Newest sent first
  const prescriptions = useMemo(
    () =>
      [...(chartFields?.prescribedMedications ?? [])]
        .sort((a, b) => (b.sent ?? '').localeCompare(a.sent ?? ''))
        .map((row) => {
          const status = takingPicked[row.resourceId!];
          if (!status || !row.statement || status === row.statement.status) return row;
          // The switch joins the history once the server has kept it.
          return { ...row, statement: { ...row.statement, status } };
        }),
    [chartFields?.prescribedMedications, takingPicked]
  );
  const [selectedIds, setSelectedIds] = useState<GridRowSelectionModel>([]);
  const [expandedIds, setExpandedIds] = useState<GridRowId[]>([]);
  // Each row's saves run one at a time, in order, so a quick second click or a note can't land before the first.
  const saveQueues = useRef(new Map<string, Promise<unknown>>());
  const latestTakingSave = useRef(new Map<string, number>());
  const [toCancel, setToCancel] = useState<PrescribedMedicationDTO[]>([]);
  const [toSendElsewhere, setToSendElsewhere] = useState<PrescribedMedicationDTO[]>([]);
  // A row that stops qualifying for any action on a refetch leaves the selection.
  const selected = prescriptions.filter(
    (prescription) => isRowSelectable(prescription) && selectedIds.includes(prescription.resourceId!)
  );
  // An action applies to a selection only if it applies to every ticked row; otherwise it says why not.
  const unavailable = (action: PrescriptionAction): string | undefined =>
    selected.length ? prescriptionActionUnavailableText(action, selected) : undefined;
  const cancelUnavailable = unavailable('cancel');
  const sendElsewhereUnavailable = unavailable('sendToAnotherPharmacy');
  const toggleExpanded = useCallback(
    (id: GridRowId): void =>
      setExpandedIds((ids) => (ids.includes(id) ? ids.filter((open) => open !== id) : [...ids, id])),
    []
  );

  /** Saves the Taking status and/or the note after the row's earlier saves, and shows what the server kept; false
   * (after telling the user) when it didn't save. */
  const updateStatement = useCallback(
    (prescription: PrescribedMedicationDTO, input: Omit<UpdateErxPrescriptionInput, 'medicationRequestId'>) => {
      const resourceId = prescription.resourceId!;
      const save = async (): Promise<boolean> => {
        if (!oystehrZambda) {
          enqueueSnackbar('Please reload and try again.', { variant: 'error' });
          return false;
        }
        try {
          const { statement } = await updateErxPrescription(oystehrZambda, {
            medicationRequestId: resourceId,
            ...input,
          });
          setSectionData((previous) => ({
            prescribedMedications: (previous.prescribedMedications ?? []).map((row) =>
              row.resourceId === resourceId ? { ...row, statement } : row
            ),
          }));
          return true;
        } catch (updateError) {
          console.error(`Error updating ${prescription.name}: ${updateError}`);
          enqueueSnackbar(`Unable to save ${prescription.name}. Please try again.`, { variant: 'error' });
          return false;
        }
      };
      const saved = (saveQueues.current.get(resourceId) ?? Promise.resolve()).then(save);
      saveQueues.current.set(resourceId, saved);
      return saved;
    },
    [oystehrZambda, setSectionData]
  );

  /** Shows the new Taking status at once and saves it in the background; the row shows what the server kept once
   * its last switch settles, so a failed save goes back. */
  const setTaking = useCallback(
    (prescription: PrescribedMedicationDTO, status: PrescriptionStatementDTO['status']): void => {
      const resourceId = prescription.resourceId!;
      const save = (latestTakingSave.current.get(resourceId) ?? 0) + 1;
      latestTakingSave.current.set(resourceId, save);
      setTakingPicked((picked) => ({ ...picked, [resourceId]: status }));
      void updateStatement(prescription, { status }).then(() => {
        if (latestTakingSave.current.get(resourceId) !== save) return;
        setTakingPicked(({ [resourceId]: _settled, ...picked }) => picked);
      });
    },
    [updateStatement]
  );

  // The chip shows the switch, so only a failed save says anything.
  const toggleTaking = useCallback(
    (prescription: PrescribedMedicationDTO): void =>
      setTaking(prescription, prescriptionTakingView(prescription).taking ? 'stopped' : 'active'),
    [setTaking]
  );

  const columns = useMemo(
    (): GridColDef<PrescribedMedicationDTO>[] => [
      // The expander leads the row, before the checkbox, as on Ottehr's other expandable tables. It opens a row's
      // details and history under it; its click doesn't also reach the row's.
      {
        ...GRID_DETAIL_PANEL_TOGGLE_COL_DEF,
        renderCell: ({ row }) => (
          <Box onClick={(event) => event.stopPropagation()}>
            <PrescriptionDetailsToggle
              expanded={expandedIds.includes(row.resourceId!)}
              onToggle={() => toggleExpanded(row.resourceId!)}
            />
          </Box>
        ),
      },
      GRID_CHECKBOX_SELECTION_COL_DEF,
      {
        sortable: false,
        field: 'name',
        headerName: 'Medication',
        flex: 1.4,
        minWidth: 220,
        // The directions read under the name; a compound's dosage form and ingredient amounts first. Hovering the
        // medication shows the row's details and history.
        renderCell: ({ row }) => (
          <PrescriptionDetailsTooltip
            prescription={row}
            practitionerName={getPractitionerName}
            practitioners={chartFields?.prescribedMedicationsRequesterPractitioners}
            visit={visit}
            expanded={expandedIds.includes(row.resourceId!)}
          >
            <Box sx={{ py: 1, whiteSpace: 'normal' }}>
              {row.order?.compound ? `Compound: ${row.name}` : row.name}
              {row.order?.compound && (
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>
                  {compoundDetailsText(row.order.compound)}
                </Typography>
              )}
              {row.instructions && (
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>
                  {row.instructions}
                </Typography>
              )}
            </Box>
          </PrescriptionDetailsTooltip>
        ),
      },
      {
        sortable: false,
        field: 'actions',
        headerName: 'Actions',
        // The icons show on hover, so the header stays blank; its name is still read out.
        renderHeader: () => null,
        width: 131,
        // The buttons and the dialogs they open (portalled, but still React children) don't open the row.
        renderCell: ({ row }) => (
          <Box className={ROW_ACTIONS_CLASS} onClick={(event) => event.stopPropagation()}>
            <ReorderButton prescription={row} readOnly={isAppointmentReadOnly} />
            <PrescriptionActionButtons
              prescription={row}
              onAction={(action) => (action === 'cancel' ? setToCancel : setToSendElsewhere)([row])}
            />
          </Box>
        ),
      },
      {
        sortable: false,
        field: 'ordered',
        headerName: 'Ordered',
        width: 110,
        // The date only, in the browser's timezone
        valueGetter: ({ row }) => formatDateToMDYWithTime(row.sent, userTimezone)?.date,
      },
      {
        sortable: false,
        field: 'status',
        headerName: 'Status',
        width: 150,
        renderCell: ({ row }) => {
          const { chip, detail } = prescriptionStatusView(row);
          const statusChip = chip ? (
            <MappedStatusChip status={chip} mapper={prescriptionChipMapper} />
          ) : (
            !!row.status && <MappedStatusChip status={row.status} mapper={medicationStatusMapper} />
          );
          // The latest event shows on hover; describeChild keeps the chip's text as its name and the event as its
          // description.
          return detail ? (
            <Tooltip title={detail} describeChild>
              <span>{statusChip}</span>
            </Tooltip>
          ) : (
            statusChip
          );
        },
      },
      {
        sortable: false,
        field: 'taking',
        headerName: 'Taking',
        width: 160,
        // Clicking the chip doesn't open the row.
        renderCell: ({ row }) => (
          <Box onClick={(event) => event.stopPropagation()}>
            <TakingChip prescription={row} onToggle={() => toggleTaking(row)} />
          </Box>
        ),
      },
      {
        sortable: false,
        field: 'supplyEnds',
        headerName: 'Supply ends',
        width: 130,
        renderCell: ({ row }) => <SupplyEndsCell prescription={row} />,
      },
      {
        sortable: false,
        field: 'note',
        headerName: 'Notes',
        flex: 1,
        minWidth: 200,
        // Clicking or typing in the note neither opens the row nor moves the grid's focus (Space would tick it).
        renderCell: ({ row }) => (
          <Box
            sx={{ width: '100%' }}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <PrescriptionNote
              note={row.statement?.note}
              name={row.name ?? ''}
              unavailable={
                row.statement ? undefined : row.status === 'stopped' ? NEVER_REACHED_PHARMACY : STATEMENT_NOT_YET
              }
              onSave={(note) => updateStatement(row, { note })}
            />
          </Box>
        ),
      },
    ],
    [
      chartFields?.prescribedMedicationsRequesterPractitioners,
      isAppointmentReadOnly,
      expandedIds,
      toggleExpanded,
      visit,
      userTimezone,
      updateStatement,
      toggleTaking,
    ]
  );

  return (
    <Stack spacing={1}>
      <Stack direction="row" gap={1} alignItems="center">
        <Typography variant="h6" color="primary.dark">
          Ordered prescriptions
        </Typography>
        {(isLoading || isFetching) && <CircularProgress size={16} />}
      </Stack>
      {!!error && <Alert severity="error">Unable to load ordered prescriptions. Please try again later.</Alert>}
      {chartFields && prescriptions.length === 0 && (
        <Typography variant="body2">No prescriptions have been ordered.</Typography>
      )}
      {prescriptions.length > 0 && (
        <>
          {/* Always there, so the table doesn't move when rows are selected. */}
          <Stack direction="row" gap={2} alignItems="center" sx={{ minHeight: 32 }}>
            {selected.length > 0 && <Typography variant="body2">{selected.length} selected</Typography>}
            <Tooltip title={cancelUnavailable ?? (selected.length ? '' : NOTHING_TICKED)}>
              <span>
                <Button
                  size="small"
                  variant="outlined"
                  color="error"
                  startIcon={<BlockIcon />}
                  disabled={selected.length === 0 || !!cancelUnavailable}
                  onClick={() => setToCancel(selected)}
                >
                  Cancel prescriptions…
                </Button>
              </span>
            </Tooltip>
            <Tooltip title={sendElsewhereUnavailable ?? (selected.length ? '' : NOTHING_TICKED)}>
              <span>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<LocalPharmacyIcon />}
                  disabled={selected.length === 0 || !!sendElsewhereUnavailable}
                  onClick={() => setToSendElsewhere(selected)}
                >
                  Send to another pharmacy…
                </Button>
              </span>
            </Tooltip>
            {selected.length > 0 && (
              <Button size="small" onClick={() => setSelectedIds([])}>
                Clear
              </Button>
            )}
          </Stack>
          <Paper>
            <DataGridPro
              rows={prescriptions}
              columns={columns}
              getRowId={(row) => row.resourceId!}
              // The directions under each name, and a note being written, make rows taller.
              getRowHeight={() => 'auto'}
              initialState={{ pagination: { paginationModel: { pageSize: 10 } } }}
              autoHeight
              pagination
              hideFooter={prescriptions.length <= 10}
              disableColumnMenu
              pageSizeOptions={[10]}
              checkboxSelection
              isRowSelectable={({ row }) => isRowSelectable(row)}
              // A click on a row's cells opens or closes its details; only the checkbox selects it.
              disableRowSelectionOnClick
              onRowClick={({ id }) => toggleExpanded(id)}
              getRowClassName={({ row }) => (expandedIds.includes(row.resourceId!) ? 'expanded' : '')}
              detailPanelExpandedRowIds={expandedIds}
              onDetailPanelExpandedRowIdsChange={setExpandedIds}
              getDetailPanelHeight={() => 'auto'}
              getDetailPanelContent={({ row }) => (
                <Box sx={{ p: '4px 16px 16px 98px', bgcolor: EXPANDED_BG }}>
                  <PrescriptionDetailsAndHistory
                    prescription={row}
                    practitionerName={getPractitionerName}
                    practitioners={chartFields?.prescribedMedicationsRequesterPractitioners}
                    visit={visit}
                  />
                </Box>
              )}
              rowSelectionModel={selected.map((prescription) => prescription.resourceId!)}
              onRowSelectionModelChange={setSelectedIds}
              sx={{
                border: 0,
                '.MuiDataGrid-row': { cursor: 'pointer' },
                // A click opens the row, so the clicked cell keeps no focus box.
                '& .MuiDataGrid-cell:focus': { outline: 'none' },
                '.expanded, .expanded:hover': { bgcolor: EXPANDED_BG },
                // A row's icons show on hover, as on the Provider Journal, and stay while the row is open. Transparent
                // rather than removed: the row doesn't move when they appear, and keyboard and screen reader users
                // still reach them. Only keyboard focus keeps them up: a clicked button keeps focus, which would leave
                // its row's icons showing. A touch screen can't hover, so there they always show.
                [`@media (hover: hover)`]: { [`.${ROW_ACTIONS_CLASS}`]: { opacity: 0 } },
                [`.MuiDataGrid-row:hover .${ROW_ACTIONS_CLASS}, .MuiDataGrid-row.expanded .${ROW_ACTIONS_CLASS}, .MuiDataGrid-row:has(:focus-visible) .${ROW_ACTIONS_CLASS}`]:
                  { opacity: 1 },
                '.MuiDataGrid-columnHeaderTitle': {
                  fontWeight: 500,
                },
              }}
            />
          </Paper>
        </>
      )}
      {toCancel.length > 0 && (
        <CancelPrescriptionsDialog
          prescriptions={toCancel}
          onClose={() => setToCancel([])}
          onSent={async () => {
            setSelectedIds([]);
            await refetch();
          }}
        />
      )}
      {toSendElsewhere.length > 0 && (
        <SendToAnotherPharmacyDialog
          prescriptions={toSendElsewhere}
          onClose={() => setToSendElsewhere([])}
          onSent={async () => {
            setSelectedIds([]);
            await refetch();
          }}
        />
      )}
    </Stack>
  );
};
