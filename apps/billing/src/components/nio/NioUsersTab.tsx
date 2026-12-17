import { Add as AddIcon } from '@mui/icons-material';
import {
  Box,
  Button,
  Card,
  Chip,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
} from '@mui/material';
import { ReactElement, useState } from 'react';
import { NIO_USER_PERMISSION_LABELS, NIO_USER_PERMISSIONS, NioPortalUser } from '../../constants/nioPortal';
import { useNioPortalSettings, useNioPortalStore } from './nioPortalStore';
import { NioUserDialog } from './NioUserDialog';

type StatusFilter = 'active' | 'disabled' | 'all';

const permissionsSummary = ({ permissions }: NioPortalUser): string =>
  permissions.length === NIO_USER_PERMISSIONS.length
    ? 'All'
    : NIO_USER_PERMISSIONS.filter((permission) => permissions.includes(permission))
        .map((permission) => NIO_USER_PERMISSION_LABELS[permission])
        .join(', ') || 'None';

export function NioUsersTab({ nioId }: { nioId: string }): ReactElement {
  const { users } = useNioPortalSettings(nioId);
  const updateSettings = useNioPortalStore((state) => state.update);
  const [status, setStatus] = useState<StatusFilter>('active');
  // The user being edited, or 'new' while inviting one.
  const [dialog, setDialog] = useState<NioPortalUser | 'new' | null>(null);

  const visible = users.filter((user) => status === 'all' || user.active === (status === 'active'));
  const edited = dialog === 'new' || dialog === null ? undefined : dialog;

  const saveUsers = (next: NioPortalUser[]): void => {
    updateSettings(nioId, { users: next });
    setDialog(null);
  };
  const changeEdited = (changes: Partial<NioPortalUser>): void =>
    saveUsers(users.map((user) => (user.id === edited?.id ? { ...user, ...changes } : user)));

  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', mb: 2 }}>
        <TextField
          select
          label="Status"
          size="small"
          value={status}
          onChange={(e) => setStatus(e.target.value as StatusFilter)}
          sx={{ width: 180 }}
        >
          <MenuItem value="active">Active</MenuItem>
          <MenuItem value="disabled">Disabled</MenuItem>
          <MenuItem value="all">All</MenuItem>
        </TextField>
        <Box sx={{ flexGrow: 1 }} />
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setDialog('new')}>
          Invite User
        </Button>
      </Box>
      <TableContainer component={Card} variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Full Name</TableCell>
              <TableCell>Title</TableCell>
              <TableCell>Phone</TableCell>
              <TableCell>Email</TableCell>
              <TableCell>Permissions</TableCell>
              <TableCell>Status</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {visible.map((user) => (
              <TableRow key={user.id} hover onClick={() => setDialog(user)} sx={{ cursor: 'pointer' }}>
                <TableCell sx={{ fontWeight: 500 }}>{user.name}</TableCell>
                <TableCell>{user.title}</TableCell>
                <TableCell>{user.phone}</TableCell>
                <TableCell>{user.email}</TableCell>
                <TableCell>{permissionsSummary(user)}</TableCell>
                <TableCell>
                  <Chip
                    size="small"
                    label={user.active ? 'Active' : 'Disabled'}
                    color={user.active ? 'success' : 'default'}
                  />
                </TableCell>
              </TableRow>
            ))}
            {visible.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} align="center" sx={{ color: 'text.secondary', py: 4 }}>
                  {users.length === 0 ? 'No portal users yet' : `No ${status} users`}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
      {dialog && (
        <NioUserDialog
          user={edited}
          onClose={() => setDialog(null)}
          onSubmit={(form) =>
            edited ? changeEdited(form) : saveUsers([...users, { ...form, id: crypto.randomUUID(), active: true }])
          }
          onSetActive={(active) => changeEdited({ active })}
        />
      )}
    </>
  );
}
