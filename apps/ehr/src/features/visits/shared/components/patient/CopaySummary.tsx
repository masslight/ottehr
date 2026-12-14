import { Box, Typography } from '@mui/material';
import { FC } from 'react';

interface CopaySummaryProps {
  amount: string;
  periodDescription: string;
  serviceTypeDescription?: string;
}

export const CopaySummary: FC<CopaySummaryProps> = ({ amount, periodDescription, serviceTypeDescription }) => (
  <Box sx={{ minWidth: 100 }}>
    <Typography variant="caption" color="text.secondary">
      Copay
    </Typography>
    <Typography variant="body2" fontWeight={600}>
      {`${amount} / ${periodDescription}`}
    </Typography>
    {serviceTypeDescription && (
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
        {serviceTypeDescription}
      </Typography>
    )}
  </Box>
);
