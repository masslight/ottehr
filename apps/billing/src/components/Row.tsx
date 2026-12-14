import { Box, Typography } from '@mui/material';
import { ReactElement, ReactNode } from 'react';
import { otherColors } from 'utils/lib/theme/billing-palette';

export function Row({
  label,
  value,
  hideBorder,
  preserveWhitespace,
}: {
  label: string;
  value: ReactNode;
  hideBorder?: boolean;
  // Render line breaks in a saved multiline value instead of letting HTML collapse them.
  preserveWhitespace?: boolean;
}): ReactElement {
  return (
    <Box sx={{ display: 'flex', py: 0.75, borderBottom: hideBorder ? '' : `1px solid ${otherColors.lightDivider}` }}>
      <Typography variant="body2" color="primary.dark" sx={{ width: 180, flexShrink: 0 }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={preserveWhitespace ? { whiteSpace: 'pre-wrap' } : undefined}>
        {value || '-'}
      </Typography>
    </Box>
  );
}
