import { Box } from '@mui/material';
import { ReactElement } from 'react';

/** Matches the tracking board's visit status chips; a request is not a visit yet, so it has no visit status. */
export const RequestedStatusChip = ({ count }: { count?: number }): ReactElement => (
  <Box
    component="span"
    sx={{
      fontSize: '12px',
      borderRadius: '4px',
      textTransform: 'uppercase',
      backgroundColor: '#FFE0B2',
      color: '#8A3D00',
      display: 'inline-block',
      padding: '2px 8px 0 8px',
      verticalAlign: 'middle',
    }}
  >
    {count ? `requested - ${count}` : 'requested'}
  </Box>
);
