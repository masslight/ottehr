import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  TextField,
  Typography,
} from '@mui/material';
import { ReactElement } from 'react';
import { Controller, FormProvider, useForm } from 'react-hook-form';
import { REQUIRED_FIELD_ERROR_MESSAGE } from 'utils/lib/validation/constants';
import { NIO_USER_PERMISSION_LABELS, NIO_USER_PERMISSIONS, NioPortalUser } from '../../constants/nioPortal';
import { EmailInput } from '../input/EmailInput';
import { PhoneInput } from '../input/PhoneInput';

export type NioUserForm = Omit<NioPortalUser, 'id' | 'active'>;

const EMPTY_USER: NioUserForm = { name: '', title: '', email: '', phone: '', permissions: [] };

/** Invites a user, or edits `user` when given. Mount it only while open so each use starts fresh. */
export function NioUserDialog({
  user,
  onClose,
  onSubmit,
  onSetActive,
}: {
  user?: NioPortalUser;
  onClose: () => void;
  onSubmit: (user: NioUserForm) => void;
  onSetActive: (active: boolean) => void;
}): ReactElement {
  const methods = useForm<NioUserForm>({ defaultValues: user ?? EMPTY_USER });
  const { control, handleSubmit, watch } = methods;
  const hasEmail = watch('email').trim() !== '';

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{user ? 'Edit User' : 'Invite User'}</DialogTitle>
      <DialogContent>
        <FormProvider {...methods}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
            <Controller
              name="name"
              control={control}
              rules={{ validate: (value) => value.trim() !== '' || REQUIRED_FIELD_ERROR_MESSAGE }}
              render={({ field: { ref, ...field }, fieldState: { error } }) => (
                <TextField
                  {...field}
                  inputRef={ref}
                  label="Full Name *"
                  size="small"
                  fullWidth
                  error={!!error}
                  helperText={error?.message}
                />
              )}
            />
            <Controller
              name="title"
              control={control}
              render={({ field: { ref, ...field } }) => (
                <TextField {...field} inputRef={ref} label="Title" size="small" fullWidth />
              )}
            />
            <EmailInput name="email" label="Email *" />
            <PhoneInput name="phone" label="Phone" />
            <Box>
              <Typography variant="subtitle2" color="primary.dark" fontWeight={600}>
                Permissions
              </Typography>
              <Controller
                name="permissions"
                control={control}
                render={({ field }) => (
                  <FormGroup>
                    {NIO_USER_PERMISSIONS.map((permission) => (
                      <FormControlLabel
                        key={permission}
                        control={
                          <Checkbox
                            size="small"
                            checked={field.value.includes(permission)}
                            onChange={(e) =>
                              field.onChange(
                                e.target.checked
                                  ? [...field.value, permission]
                                  : field.value.filter((other) => other !== permission)
                              )
                            }
                          />
                        }
                        label={NIO_USER_PERMISSION_LABELS[permission]}
                      />
                    ))}
                  </FormGroup>
                )}
              />
            </Box>
          </Box>
        </FormProvider>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {user && (
          <Button color={user.active ? 'error' : 'primary'} onClick={() => onSetActive(!user.active)}>
            {user.active ? 'Disable User' : 'Enable User'}
          </Button>
        )}
        <Box sx={{ flexGrow: 1 }} />
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!hasEmail} onClick={handleSubmit(onSubmit)}>
          {user ? 'Save' : 'Invite'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
