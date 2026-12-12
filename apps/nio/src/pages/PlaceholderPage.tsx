import { Container, Typography } from '@mui/material';
import { FC, ReactElement } from 'react';

// Stand-in content for prototype pages that are not built out yet.
export const PlaceholderPage: FC<{ title: string }> = ({ title }): ReactElement => (
  <Container maxWidth="xl" sx={{ py: 4 }}>
    <Typography variant="h3" color="primary.dark">
      {title}
    </Typography>
  </Container>
);
