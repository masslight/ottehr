import { Chip } from '@mui/material';
import { ChipProps } from '@mui/material/Chip';
import { ReactElement } from 'react';
import { REQUEST_STATUS_LABELS, RequestStatus } from '../state/requests.store';

const STATUS_CHIP_COLOR: Record<RequestStatus, ChipProps['color']> = {
  draft: 'default',
  requested: 'warning',
  scheduled: 'info',
  completed: 'success',
  expired: 'error',
  cancelled: 'default',
};

const STATUS_CHIP_VARIANT: Record<RequestStatus, ChipProps['variant']> = {
  draft: 'outlined',
  requested: 'outlined',
  scheduled: 'filled',
  completed: 'filled',
  expired: 'filled',
  cancelled: 'filled',
};

export const RequestStatusChip = ({ status, ...chipProps }: { status: RequestStatus } & ChipProps): ReactElement => (
  <Chip
    label={REQUEST_STATUS_LABELS[status]}
    size="small"
    color={STATUS_CHIP_COLOR[status]}
    variant={STATUS_CHIP_VARIANT[status]}
    {...chipProps}
  />
);
