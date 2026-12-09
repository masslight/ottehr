import { Chip, ChipProps } from '@mui/material';
import { ReactElement } from 'react';
import { OUTREACH_TASK_STATUS_LABELS } from 'utils/lib/helpers/rcm/scheduled-outreach-config';
import { otherColors, palette } from 'utils/lib/theme/billing-palette';

const NEUTRAL = { backgroundColor: otherColors.outreachNeutralBg, color: otherColors.outreachNeutralText };

const STATUS_CHIP_STYLES: Record<string, { backgroundColor: string; color: string }> = {
  draft: NEUTRAL,
  requested: { backgroundColor: otherColors.outreachPendingBg, color: otherColors.outreachPendingText },
  'in-progress': { backgroundColor: otherColors.outreachInfoBg, color: otherColors.outreachInfoText },
  completed: { backgroundColor: otherColors.outreachSuccessBg, color: palette.success.dark },
  'on-hold': { backgroundColor: otherColors.outreachWarningBg, color: palette.warning.dark },
  failed: { backgroundColor: otherColors.outreachErrorText, color: palette.background.paper },
  cancelled: { backgroundColor: otherColors.outreachErrorBg, color: otherColors.outreachErrorText },
};

export function OutreachStatusChip({
  status,
  ...chipProps
}: { status: string } & Omit<ChipProps, 'label' | 'size' | 'sx'>): ReactElement {
  const style = STATUS_CHIP_STYLES[status] ?? NEUTRAL;
  return (
    <Chip
      {...chipProps}
      label={OUTREACH_TASK_STATUS_LABELS[status] ?? status}
      size="small"
      sx={{
        borderRadius: '4px',
        fontSize: 12,
        fontWeight: 500,
        ...style,
        '& .MuiChip-deleteIcon': {
          color: style.color,
          opacity: 0.7,
          '&:hover': { color: style.color, opacity: 1 },
        },
      }}
    />
  );
}
