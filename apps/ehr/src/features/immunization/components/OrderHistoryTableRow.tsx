import { DeleteOutlined as DeleteIcon, EditOutlined as EditIcon } from '@mui/icons-material';
import { IconButton, TableCell, TableRow, Typography } from '@mui/material';
import { alpha, Stack, useTheme } from '@mui/system';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import React, { ReactElement, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { dataTestIds } from 'src/constants/data-test-ids';
import { OrderStatusChip } from 'src/features/immunization/components/OrderStatusChip';
import {
  ReasonListCodes,
  reasonListValues,
} from 'src/features/visits/in-person/components/medication-administration/medicationTypes';
import { useCancelImmunizationOrder } from 'src/features/visits/in-person/hooks/useImmunization';
import {
  getImmunizationOrderEditUrl,
  getImmunizationVaccineDetailsUrl,
} from 'src/features/visits/in-person/routing/helpers';
import { searchRouteByCode } from 'utils/lib/fhir/medication-administration';
import { ImmunizationOrder } from 'utils/lib/types/data/immunization/types';
import { enqueueOrderDeleteWarnings } from '../../visits/shared/utils/orderDeleteWarnings';
import { enqueueFundingSourceWarnings } from '../common';

interface Props {
  order: ImmunizationOrder;
  showActions: boolean;
  showGiven?: boolean;
  onEditOrder?: (orderId: string) => void;
  onShowDetails?: (orderId: string) => void;
}

export const OrderHistoryTableRow: React.FC<Props> = ({
  order,
  showActions,
  showGiven = true,
  onEditOrder,
  onShowDetails,
}) => {
  const theme = useTheme();
  const navigate = useNavigate();
  const { id: appointmentId } = useParams();
  const [isDeleteDialogOpened, setIsDeleteDialogOpened] = useState(false);

  const navigateToEditOrder = (): void => {
    if (onEditOrder) {
      onEditOrder(order.id);
      return;
    }
    if (!appointmentId) {
      enqueueSnackbar('navigation error', { variant: 'error' });
      return;
    }
    navigate(getImmunizationOrderEditUrl(appointmentId, order.id));
  };

  const { mutateAsync: cancelOrder, isPending: isDeleting } = useCancelImmunizationOrder(order.encounterId);

  const handleConfirmDelete = async (): Promise<void> => {
    try {
      const response = await cancelOrder({
        orderId: order.id,
      });
      enqueueOrderDeleteWarnings(response);
      enqueueFundingSourceWarnings(response);
    } catch {
      enqueueSnackbar('An error occurred while deleting the vaccine order. Please try again.', { variant: 'error' });
    } finally {
      setIsDeleteDialogOpened(false);
    }
  };

  const isPending = order.status === 'pending';
  const isCancelled = order.status === 'cancelled';

  const navigateToDetails = (): void => {
    if (onShowDetails) {
      onShowDetails(order.id);
      return;
    }
    if (!appointmentId) return;
    requestAnimationFrame(() => {
      navigate(`${getImmunizationVaccineDetailsUrl(appointmentId)}?scrollTo=${order.id}`);
    });
  };

  const handleRowClick = (): void => {
    if (!showActions) return;
    navigateToDetails();
  };

  return (
    <TableRow
      sx={{
        ...(showActions
          ? {
              '&:hover': {
                backgroundColor: alpha(theme.palette.primary.main, 0.04),
              },
              willChange: 'background-color',
              cursor: 'pointer',
            }
          : { cursor: 'default' }),
      }}
      onClick={handleRowClick}
      data-testid={dataTestIds.immunizationPage.marTableRow(order.id)}
    >
      <TableCell data-testid={dataTestIds.immunizationPage.marTableVaccineCell}>
        {order.details.medication.name}
      </TableCell>
      <TableCell>
        <span data-testid={dataTestIds.immunizationPage.marTableDoseRouteCell}>
          {order.details.dose} {order.details.units}{' '}
          {order.details.route ? `/ ${searchRouteByCode(order.details.route)?.display}` : null}
        </span>
        <span data-testid={dataTestIds.immunizationPage.marTableInstructionsCell}>
          {grayText(order.details.instructions)}
        </span>
      </TableCell>
      <TableCell>
        <span data-testid={dataTestIds.immunizationPage.marTableOrderedDateCell}>
          {formatDateTime(order.details.orderedDateTime)}{' '}
        </span>
        <span data-testid={dataTestIds.immunizationPage.marTableOrderedPersonCell}>
          {grayText(order.details.orderedProvider.name)}
        </span>
      </TableCell>
      {showGiven && (
        <TableCell>
          {(order.status === 'administered-partly' || order.status === 'administered') && (
            <>
              <span data-testid={dataTestIds.immunizationPage.marTableGivenDateCell}>
                {formatDateTime(order.administrationDetails?.administeredDateTime)}
              </span>
              <span data-testid={dataTestIds.immunizationPage.marTableGivenPersonCell}>
                {grayText(order.administrationDetails?.administeredProvider?.name)}
              </span>
            </>
          )}
        </TableCell>
      )}
      <TableCell>
        <Stack direction="row" justifyContent="space-between">
          <Stack>
            <OrderStatusChip status={order.status} dataTestId={dataTestIds.immunizationPage.marTableStatusCell} />
            <span data-testid={dataTestIds.immunizationPage.marTableReasonCell}>
              {!isCancelled && (reasonListValues[order.reason as ReasonListCodes] ?? order.reason)}
            </span>
          </Stack>
          {showActions ? (
            <Stack direction="row" onClick={(e) => e.stopPropagation()}>
              <IconButton size="small" aria-label="edit" onClick={isPending ? navigateToEditOrder : navigateToDetails}>
                <EditIcon sx={{ color: theme.palette.primary.dark }} />
              </IconButton>
              {!isCancelled && (
                <>
                  <IconButton size="small" aria-label="delete" onClick={() => setIsDeleteDialogOpened(true)}>
                    <DeleteIcon sx={{ color: theme.palette.error.main }} />
                  </IconButton>
                  <AppDialog
                    variant="destructive"
                    open={isDeleteDialogOpened}
                    onClose={() => setIsDeleteDialogOpened(false)}
                    title="Delete immunization order"
                    primary={{ label: 'Delete Order', onClick: handleConfirmDelete, loading: isDeleting }}
                  >
                    <span data-testid={dataTestIds.dialog.message}>
                      Are you sure you want to delete the immunization order?
                    </span>
                  </AppDialog>
                </>
              )}
            </Stack>
          ) : null}
        </Stack>
      </TableCell>
    </TableRow>
  );
};

function formatDateTime(dateTime: string | undefined): string | undefined {
  if (!dateTime) {
    return undefined;
  }
  return DateTime.fromISO(dateTime)?.toFormat('MM/dd/yyyy hh:mm a');
}

function grayText(text: string | undefined): ReactElement {
  return <Typography sx={{ fontSize: '14px', color: '#00000099' }}>{text}</Typography>;
}
