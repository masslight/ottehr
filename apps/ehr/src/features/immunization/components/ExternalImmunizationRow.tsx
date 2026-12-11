import { DeleteOutlined as DeleteIcon } from '@mui/icons-material';
import { IconButton, Stack, TableCell, TableRow, Typography, useTheme } from '@mui/material';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import React, { useState } from 'react';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { dataTestIds } from 'src/constants/data-test-ids';
import { OrderStatusChip } from 'src/features/immunization/components/OrderStatusChip';
import { useDeleteExternalImmunization } from 'src/features/visits/in-person/hooks/useImmunization';
import { IMMUNIZATION_EXTERNAL_SOURCES, IMMUNIZATION_SOURCE_UNSPECIFIED } from 'utils/lib/fhir/immunization';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import { PatientImmunizationRecord } from 'utils/lib/types/data/immunization/types';

/** The history reads an undated external dose as this. */
export const DATE_UNKNOWN_LABEL = 'Date unknown';

const sourceLabel = (record: PatientImmunizationRecord): string =>
  IMMUNIZATION_EXTERNAL_SOURCES.find((source) => source.value === record.source)?.label ??
  IMMUNIZATION_SOURCE_UNSPECIFIED.label;

const dateGivenLabel = (record: PatientImmunizationRecord): string =>
  record.dateGiven ? DateTime.fromISO(record.dateGiven).toFormat('MM/dd/yyyy') : DATE_UNKNOWN_LABEL;

interface Props {
  record: PatientImmunizationRecord;
  /** The patient whose history this is: with it, the row can be deleted. Absent where the history is read-only. */
  deleteForPatientId?: string;
}

/** A dose administered externally in the immunization history: tagged External, with where and from what source. */
export const ExternalImmunizationRow: React.FC<Props> = ({ record, deleteForPatientId }) => {
  const theme = useTheme();
  const [isDeleteDialogOpened, setIsDeleteDialogOpened] = useState(false);
  const { mutateAsync: deleteExternalImmunization, isPending: isDeleting } = useDeleteExternalImmunization();

  const handleConfirmDelete = async (): Promise<void> => {
    if (!deleteForPatientId) return;
    try {
      await deleteExternalImmunization({ immunizationId: record.id, patientId: deleteForPatientId });
    } catch (error) {
      enqueueSnackbar(
        getApiError({
          error,
          defaultError: 'An error occurred while deleting the external immunization. Please try again.',
        }),
        { variant: 'error' }
      );
    } finally {
      setIsDeleteDialogOpened(false);
    }
  };

  return (
    <TableRow sx={{ cursor: 'default' }} data-testid={dataTestIds.immunizationPage.externalImmunizationRow(record.id)}>
      <TableCell>
        {record.vaccineName}
        {record.place && <Typography sx={{ fontSize: '14px', color: '#00000099' }}>{record.place}</Typography>}
      </TableCell>
      <TableCell>
        <Typography sx={{ fontSize: '14px', color: '#00000099' }}>
          {[`from ${sourceLabel(record)}`, record.lot && `lot ${record.lot}`, record.manufacturer]
            .filter(Boolean)
            .join(' · ')}
        </Typography>
      </TableCell>
      <TableCell />
      <TableCell>{dateGivenLabel(record)}</TableCell>
      <TableCell>
        <Stack direction="row" justifyContent="space-between">
          <OrderStatusChip status="external" />
          {deleteForPatientId && (
            <>
              <IconButton
                size="small"
                aria-label={`delete external immunization ${record.vaccineName}`}
                onClick={() => setIsDeleteDialogOpened(true)}
                data-testid={dataTestIds.immunizationPage.externalImmunizationDeleteButton}
              >
                <DeleteIcon sx={{ color: theme.palette.error.main }} />
              </IconButton>
              <AppDialog
                variant="destructive"
                open={isDeleteDialogOpened}
                onClose={() => setIsDeleteDialogOpened(false)}
                title="Delete external immunization"
                primary={{ label: 'Delete Immunization', onClick: handleConfirmDelete, loading: isDeleting }}
              >
                <span data-testid={dataTestIds.dialog.message}>
                  {`Are you sure you want to delete ${record.vaccineName}, administered externally (${
                    record.dateGiven ? `given ${dateGivenLabel(record)}` : DATE_UNKNOWN_LABEL.toLowerCase()
                  }), from the immunization history?`}
                </span>
              </AppDialog>
            </>
          )}
        </Stack>
      </TableCell>
    </TableRow>
  );
};
