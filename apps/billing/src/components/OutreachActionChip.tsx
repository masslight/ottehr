import { alpha, Chip, ChipProps } from '@mui/material';
import { ReactElement } from 'react';
import { ActionType } from 'utils/lib/types/api/scheduled-outreach.types';

const ACTION_CHIP_COLORS: Record<string, ChipProps['color']> = {
  'send-notification': 'success',
  'charge-card': 'warning',
  'refer-to-collections': 'error',
  log: 'default',
} satisfies Record<ActionType, ChipProps['color']>;

export function OutreachActionChip({
  actionType,
  label,
  ...chipProps
}: { actionType: string; label: string } & Omit<
  ChipProps,
  'label' | 'color' | 'variant' | 'size' | 'sx'
>): ReactElement {
  return (
    <Chip
      {...chipProps}
      label={label}
      color={ACTION_CHIP_COLORS[actionType] ?? 'default'}
      variant="outlined"
      size="small"
      sx={{
        borderRadius: '4px',
        fontSize: 13,
        fontWeight: 500,
        '&.MuiChip-colorWarning': {
          color: 'warning.dark',
          borderColor: (theme) => alpha(theme.palette.warning.dark, 0.7),
          '& .MuiChip-deleteIcon': {
            color: (theme) => alpha(theme.palette.warning.dark, 0.7),
            '&:hover': { color: 'warning.dark' },
          },
        },
      }}
    />
  );
}
