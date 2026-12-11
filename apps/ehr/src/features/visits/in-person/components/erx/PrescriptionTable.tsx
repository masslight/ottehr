import BlockIcon from '@mui/icons-material/Block';
import LocalPharmacyIcon from '@mui/icons-material/LocalPharmacy';
import ReplayIcon from '@mui/icons-material/Replay';
import { Alert, Box, Button, CircularProgress, IconButton, Paper, Tooltip, Typography } from '@mui/material';
import { Stack } from '@mui/system';
import { Practitioner } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { FC, useCallback, useMemo, useState } from 'react';
import { MappedStatusChip } from 'src/components/MappedStatusChip';
import { dataTableClasses } from 'ui-components/lib/components/data-table/classes';
import { DataTable } from 'ui-components/lib/components/data-table/DataTable';
import { DataTableColumn, DataTableRowId } from 'ui-components/lib/components/data-table/types';
import { isInPersonAppointment } from 'utils/lib/fhir/moduleIdentification';
import { getFullestAvailableName } from 'utils/lib/fhir/patient';
import { getAppointmentType } from 'utils/lib/helpers/helpers';
import { PrescribedMedicationDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { formatDateToMDYWithTime } from 'utils/lib/utils/date';
import { medicationStatusMapper } from '../../../shared/components/plan-tab/ERxContainer';
import { useChartSection } from '../../../shared/hooks/useChartSection';
import { useGetAppointmentAccessibility } from '../../../shared/hooks/useGetAppointmentAccessibility';
import { useAppointmentData } from '../../../shared/stores/appointment/appointment.store';
import { CancelPrescriptionsDialog } from './CancelPrescriptionsDialog';
import { PrescriptionDetailsAndHistory, PrescriptionDetailsTooltip, PrescriptionVisit } from './PrescriptionHistory';
import { compoundDetailsText } from './prescriptionLines';
import {
  isPrescriptionActionAvailable,
  PrescriptionAction,
  prescriptionActionUnavailableText,
  prescriptionStatusView,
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
  const { isLoading, isFetching, error, refetch, data: chartFields } = useChartSection('plan');
  const { appointment, encounter } = useAppointmentData();
  const { isAppointmentReadOnly } = useGetAppointmentAccessibility();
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
  // Newest sent first
  const prescriptions = useMemo(
    () => [...(chartFields?.prescribedMedications ?? [])].sort((a, b) => (b.sent ?? '').localeCompare(a.sent ?? '')),
    [chartFields?.prescribedMedications]
  );
  const [selectedIds, setSelectedIds] = useState<DataTableRowId[]>([]);
  const [expandedIds, setExpandedIds] = useState<DataTableRowId[]>([]);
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
    (id: DataTableRowId): void =>
      setExpandedIds((ids) => (ids.includes(id) ? ids.filter((open) => open !== id) : [...ids, id])),
    []
  );

  const columns = useMemo(
    // The table's caret leads each row, before the checkbox, and opens the row's details and history under it.
    (): DataTableColumn<PrescribedMedicationDTO>[] => [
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
        valueGetter: (_value, row) => formatDateToMDYWithTime(row.sent, userTimezone)?.date,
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
    ],
    [chartFields?.prescribedMedicationsRequesterPractitioners, isAppointmentReadOnly, expandedIds, visit, userTimezone]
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
            <DataTable
              rows={prescriptions}
              columns={columns}
              getRowId={(row) => row.resourceId!}
              aria-label="Ordered prescriptions"
              // The directions under each name make rows taller.
              rowHeight="auto"
              initialState={{ pagination: { paginationModel: { pageSize: 10 } } }}
              autoHeight
              pagination
              hideFooter={prescriptions.length <= 10}
              pageSizeOptions={[10]}
              checkboxSelection
              isRowSelectable={({ row }) => isRowSelectable(row)}
              // A click on a row's cells opens or closes its details; only the checkbox selects it.
              onRowClick={({ id }) => toggleExpanded(id)}
              detailPanelExpandedRowIds={expandedIds}
              onDetailPanelExpandedRowIdsChange={setExpandedIds}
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
                [`.${dataTableClasses.rowExpanded}, .${dataTableClasses.rowExpanded}:hover`]: { bgcolor: EXPANDED_BG },
                // A row's icons show on hover, as on the Provider Journal, and stay while the row is open. Transparent
                // rather than removed: the row doesn't move when they appear, and keyboard and screen reader users
                // still reach them. Only keyboard focus keeps them up: a clicked button keeps focus, which would leave
                // its row's icons showing. A touch screen can't hover, so there they always show.
                [`@media (hover: hover)`]: { [`.${ROW_ACTIONS_CLASS}`]: { opacity: 0 } },
                [`.${dataTableClasses.row}:hover .${ROW_ACTIONS_CLASS}, .${dataTableClasses.rowExpanded} .${ROW_ACTIONS_CLASS}, .${dataTableClasses.row}:has(:focus-visible) .${ROW_ACTIONS_CLASS}`]:
                  { opacity: 1 },
                [`.${dataTableClasses.columnHeaderTitle}`]: {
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
