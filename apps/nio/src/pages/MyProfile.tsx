import { Container, Paper, Typography } from '@mui/material';
import { ReactElement } from 'react';
import { MOCK_USER } from '../constants/mockUser';

export default function MyProfile(): ReactElement {
  return (
    <Container maxWidth="xl" sx={{ py: 4 }}>
      <Typography variant="h3" color="primary.dark" sx={{ mb: 3 }}>
        My Profile
      </Typography>
      <Paper sx={{ p: 3, maxWidth: 480 }}>
        <Typography variant="subtitle1">{MOCK_USER.name}</Typography>
        <Typography variant="body2" color="text.secondary">
          {MOCK_USER.email}
        </Typography>
      </Paper>
    </Container>
  );
}
