import { otherColors } from '@ehrTheme/colors';
import { Box, Typography } from '@mui/material';
import { FC, ReactNode } from 'react';

interface Props {
  title: string;
  /** The reminder lines, one `<li>` each. */
  children: ReactNode;
  dataTestId?: string;
}

/** A procedure's reminders, under its sentences: warnings the provider can act on, never a block on saving. */
export const ReminderBox: FC<Props> = ({ title, children, dataTestId }) => (
  <Box
    sx={{
      borderLeft: 4,
      borderColor: 'warning.main',
      backgroundColor: '#FFF4E5',
      color: otherColors.warningText,
      borderRadius: 1,
      px: 1.5,
      py: 1,
      fontSize: 13,
    }}
    data-testid={dataTestId}
  >
    <Typography sx={{ fontSize: 13, fontWeight: 600 }}>{title}</Typography>
    <Box component="ul" sx={{ m: 0, pl: 2.25 }}>
      {children}
    </Box>
    <Typography sx={{ fontSize: 13 }}>You can still save; this is a reminder, not a block.</Typography>
  </Box>
);
