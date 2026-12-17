import { Box, Card, CardContent, Typography } from '@mui/material';
import { ReactElement, ReactNode } from 'react';

/** Two-column layout shared by the organization's boxes. */
export function NioBoxGrid({ children }: { children: ReactNode }): ReactElement {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2, alignItems: 'start' }}>
      {children}
    </Box>
  );
}

export function NioBox({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <Card variant="outlined">
      <CardContent>
        <Typography variant="h6" color="primary.dark" fontWeight={600} fontSize={16} sx={{ mb: 1.5 }}>
          {title}
        </Typography>
        {children}
      </CardContent>
    </Card>
  );
}
