import { Box, Container, Paper, Stack, Typography } from '@mui/material';
import { ReactElement } from 'react';
import { NotificationSettings } from '../components/NotificationSettings';
import { PermissionList } from '../components/PermissionList';
import { MOCK_USER } from '../constants/mockUser';
import { NO_PERMISSIONS, useUsersStore } from '../state/users.store';

const InfoItem = ({ label, value }: { label: string; value: string }): ReactElement => (
  <Box>
    <Typography variant="caption" color="text.secondary">
      {label}
    </Typography>
    <Typography variant="body1">{value || '—'}</Typography>
  </Box>
);

export default function MyProfile(): ReactElement {
  const user = useUsersStore((state) => state.users.find((candidate) => candidate.id === MOCK_USER.id));

  return (
    <Container maxWidth="xl" sx={{ py: 4 }}>
      <Typography variant="h3" color="primary.dark" sx={{ mb: 3 }}>
        My Profile
      </Typography>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: '2fr 3fr' },
          gap: 3,
          alignItems: 'start',
          maxWidth: 1100,
        }}
      >
        <Paper sx={{ p: 3 }}>
          <Typography variant="h5" color="primary.dark" sx={{ mb: 2 }}>
            Profile
          </Typography>
          <Stack spacing={1.5}>
            <InfoItem label="Full Name" value={user?.name ?? MOCK_USER.name} />
            <InfoItem label="Title" value={user?.title ?? ''} />
            <InfoItem label="Email" value={user?.email ?? MOCK_USER.email} />
          </Stack>
          <Typography variant="subtitle2" color="text.secondary" sx={{ mt: 3, mb: 1 }}>
            Permissions
          </Typography>
          <PermissionList permissions={user?.permissions ?? NO_PERMISSIONS} />
        </Paper>
        <NotificationSettings />
      </Box>
    </Container>
  );
}
