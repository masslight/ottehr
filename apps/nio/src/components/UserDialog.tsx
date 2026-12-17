import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  FormGroup,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { ChangeEvent, FC, useEffect, useState } from 'react';
import { MOCK_USER } from '../constants/mockUser';
import { PERMISSION_DENIED_COLOR, PERMISSION_GRANTED_COLOR, PERMISSION_ICONS } from '../constants/permissionIcons';
import { NO_PERMISSIONS, OrgUser, OrgUserDetails, PERMISSION_LABELS, PermissionKey } from '../state/users.store';

const EMPTY_FORM: OrgUserDetails = {
  name: '',
  title: '',
  email: '',
  phone: '',
  isMobile: false,
  permissions: NO_PERMISSIONS,
};

/** Invite a new user (no `user` prop) or edit an existing one (`user` set). */
export const UserDialog: FC<{
  open: boolean;
  user?: OrgUser;
  onClose: () => void;
  onSubmit: (user: OrgUserDetails) => void;
  onSetActive?: (active: boolean) => void;
}> = ({ open, user, onClose, onSubmit, onSetActive }) => {
  const [form, setForm] = useState<OrgUserDetails>(EMPTY_FORM);
  const [touched, setTouched] = useState<{ name: boolean; email: boolean }>({ name: false, email: false });

  useEffect(() => {
    if (open) {
      setForm(
        user
          ? {
              name: user.name,
              title: user.title,
              email: user.email,
              phone: user.phone,
              isMobile: user.isMobile,
              permissions: user.permissions,
            }
          : EMPTY_FORM
      );
      setTouched({ name: false, email: false });
    }
  }, [open, user]);

  const setField =
    (field: 'name' | 'title' | 'email' | 'phone') =>
    (event: ChangeEvent<HTMLInputElement>): void =>
      setForm((prev) => ({ ...prev, [field]: event.target.value }));

  const togglePermission = (key: PermissionKey) => (): void =>
    setForm((prev) => ({ ...prev, permissions: { ...prev.permissions, [key]: !prev.permissions[key] } }));

  const handleSubmit = (): void => {
    onSubmit(form);
    onClose();
  };

  // Disabling your own account would lock you out of the portal.
  const isSelf = user?.id === MOCK_USER.id;

  const canSubmit = form.name.trim() !== '' && form.email.trim() !== '';

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle color="primary.dark" variant="h4">
        {user ? 'Edit User' : 'Invite User'}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            label="Full Name"
            value={form.name}
            onChange={setField('name')}
            onBlur={() => setTouched((prev) => ({ ...prev, name: true }))}
            required
            error={touched.name && form.name.trim() === ''}
            helperText={touched.name && form.name.trim() === '' ? 'Full name is required' : undefined}
            fullWidth
            autoFocus={!user}
          />
          <TextField label="Title" value={form.title} onChange={setField('title')} fullWidth />
          <TextField
            label="Email"
            type="email"
            value={form.email}
            onChange={setField('email')}
            onBlur={() => setTouched((prev) => ({ ...prev, email: true }))}
            required
            error={touched.email && form.email.trim() === ''}
            helperText={touched.email && form.email.trim() === '' ? 'Email is required' : undefined}
            fullWidth
          />
          <Stack direction="row" spacing={2} alignItems="center">
            <TextField label="Phone" value={form.phone} onChange={setField('phone')} sx={{ flex: 1 }} />
            <FormControlLabel
              control={
                <Checkbox
                  checked={form.isMobile}
                  onChange={() => setForm((prev) => ({ ...prev, isMobile: !prev.isMobile }))}
                />
              }
              label="Mobile (can receive SMS)"
            />
          </Stack>
          <Divider />
          <Typography variant="h5" color="primary.dark">
            Permissions
          </Typography>
          <FormGroup>
            {(Object.keys(PERMISSION_LABELS) as PermissionKey[]).map((key) => {
              const Icon = PERMISSION_ICONS[key];
              return (
                <FormControlLabel
                  key={key}
                  control={<Checkbox checked={form.permissions[key]} onChange={togglePermission(key)} />}
                  label={
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Icon
                        sx={{
                          fontSize: 20,
                          color: form.permissions[key] ? PERMISSION_GRANTED_COLOR : PERMISSION_DENIED_COLOR,
                        }}
                      />
                      <span>{PERMISSION_LABELS[key]}</span>
                    </Stack>
                  }
                />
              );
            })}
          </FormGroup>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {user && onSetActive && (
          <Tooltip title={isSelf ? 'You cannot disable your own account' : ''}>
            <span>
              <Button
                color={user.active ? 'error' : 'primary'}
                disabled={isSelf}
                onClick={() => {
                  onSetActive(!user.active);
                  onClose();
                }}
              >
                {user.active ? 'Disable User' : 'Enable User'}
              </Button>
            </span>
          </Tooltip>
        )}
        <Box sx={{ flexGrow: 1 }} />
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!canSubmit} onClick={handleSubmit}>
          {user ? 'Save Changes' : 'Send Invite'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
