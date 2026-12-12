import { Add as AddIcon } from '@mui/icons-material';
import {
  Box,
  Button,
  Container,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from '@mui/material';
import { ReactElement, useState } from 'react';
import { GenericToolTip } from '../components/GenericToolTip';
import { UserDialog } from '../components/UserDialog';
import { MOCK_USER } from '../constants/mockUser';
import { PERMISSION_DENIED_COLOR, PERMISSION_GRANTED_COLOR, PERMISSION_ICONS } from '../constants/permissionIcons';
import { OrgUser, PERMISSION_LABELS, PermissionKey, useUsersStore } from '../state/users.store';

const MobileChip = (): ReactElement => (
  <Tooltip title="Mobile — can receive SMS">
    <Box
      sx={{
        width: 18,
        height: 18,
        borderRadius: '50%',
        bgcolor: 'success.main',
        color: 'success.contrastText',
        display: 'grid',
        placeItems: 'center',
        fontSize: 11,
        fontWeight: 500,
        lineHeight: 1,
        flexShrink: 0,
      }}
    >
      m
    </Box>
  </Tooltip>
);

const PermissionIcons = ({ user }: { user: OrgUser }): ReactElement => (
  <Box
    sx={{
      display: 'grid',
      gridTemplateColumns: 'repeat(3, auto)',
      gap: 0.5,
      width: 'fit-content',
    }}
  >
    {(Object.keys(PERMISSION_LABELS) as PermissionKey[]).map((key) => {
      const Icon = PERMISSION_ICONS[key];
      const granted = user.permissions[key];
      return (
        <Icon key={key} sx={{ fontSize: 18, color: granted ? PERMISSION_GRANTED_COLOR : PERMISSION_DENIED_COLOR }} />
      );
    })}
  </Box>
);

const PermissionsToolTipContent = ({ user }: { user: OrgUser }): ReactElement => (
  <Box sx={{ margin: 2, display: 'flex', flexDirection: 'column', gap: 1 }}>
    <Typography sx={{ fontWeight: 600 }}>Permissions</Typography>
    {(Object.keys(PERMISSION_LABELS) as PermissionKey[]).map((key) => {
      const Icon = PERMISSION_ICONS[key];
      const granted = user.permissions[key];
      return (
        <Box key={key} sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
          <Icon sx={{ marginRight: 0.75, color: granted ? PERMISSION_GRANTED_COLOR : PERMISSION_DENIED_COLOR }} />
          <Typography sx={granted ? {} : { color: '#78909C' }}>{PERMISSION_LABELS[key]}</Typography>
        </Box>
      );
    })}
  </Box>
);

export default function Users(): ReactElement {
  const { users, addUser, updateUser } = useUsersStore();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [editUser, setEditUser] = useState<OrgUser | undefined>(undefined);

  return (
    <Container maxWidth="xl" sx={{ py: 4 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 3 }}>
        <Typography variant="h3" color="primary.dark">
          Users
        </Typography>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setInviteOpen(true)}>
          Invite
        </Button>
      </Stack>
      <TableContainer component={Paper}>
        <Table>
          <TableHead>
            <TableRow>
              <TableCell>Full Name</TableCell>
              <TableCell>Title</TableCell>
              <TableCell>Phone</TableCell>
              <TableCell>Email</TableCell>
              <TableCell>Permissions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {users.map((user) => (
              <GenericToolTip key={user.id} title={<PermissionsToolTipContent user={user} />} customWidth={340}>
                <TableRow hover onClick={() => setEditUser(user)} sx={{ cursor: 'pointer' }}>
                  <TableCell sx={{ fontWeight: 500 }}>
                    {user.name}
                    {user.email === MOCK_USER.email && (
                      <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                        (You)
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>{user.title}</TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <span>{user.phone}</span>
                      {user.isMobile && user.phone && <MobileChip />}
                    </Stack>
                  </TableCell>
                  <TableCell>{user.email}</TableCell>
                  <TableCell>
                    <PermissionIcons user={user} />
                  </TableCell>
                </TableRow>
              </GenericToolTip>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <UserDialog open={inviteOpen} onClose={() => setInviteOpen(false)} onSubmit={addUser} />
      <UserDialog
        open={editUser !== undefined}
        user={editUser}
        onClose={() => setEditUser(undefined)}
        onSubmit={(updates) => editUser && updateUser(editUser.id, updates)}
      />
    </Container>
  );
}
