import {
  Button,
  Checkbox,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { ReactElement, useState } from 'react';
import { MOCK_USER } from '../constants/mockUser';
import {
  NOTIFICATION_CHANNEL_LABELS,
  NOTIFICATION_LABELS,
  NotificationChannel,
  NotificationType,
  useNotificationsStore,
} from '../state/notifications.store';
import { useUsersStore } from '../state/users.store';

const TYPES = Object.keys(NOTIFICATION_LABELS) as NotificationType[];
const CHANNELS = Object.keys(NOTIFICATION_CHANNEL_LABELS) as NotificationChannel[];

const isValidPhone = (phone: string): boolean => phone.replace(/\D/g, '').length === 10;

export const NotificationSettings = (): ReactElement => {
  const { preferences, setPreferences } = useNotificationsStore();
  const user = useUsersStore((state) => state.users.find((candidate) => candidate.id === MOCK_USER.id));
  const updateUser = useUsersStore((state) => state.updateUser);
  const savedPhone = user?.phone ?? '';

  const [draft, setDraft] = useState(preferences);
  const [phone, setPhone] = useState(savedPhone);

  const isDirty =
    phone !== savedPhone ||
    TYPES.some((type) => CHANNELS.some((channel) => draft[type][channel] !== preferences[type][channel]));
  // A number is only needed when something is actually sent by SMS.
  const smsEnabled = TYPES.some((type) => draft[type].sms);
  const phoneError = (smsEnabled || phone.trim() !== '') && !isValidPhone(phone);

  const toggle = (type: NotificationType, channel: NotificationChannel): void =>
    setDraft((prev) => ({ ...prev, [type]: { ...prev[type], [channel]: !prev[type][channel] } }));

  const save = (): void => {
    setPreferences(draft);
    if (user && phone !== savedPhone) {
      updateUser(user.id, { ...user, phone });
    }
  };

  const cancel = (): void => {
    setDraft(preferences);
    setPhone(savedPhone);
  };

  return (
    <Paper sx={{ p: 3 }}>
      <Typography variant="h5" color="primary.dark" sx={{ mb: 2 }}>
        Notification Settings
      </Typography>
      <TextField
        label="Mobile Phone"
        value={phone}
        onChange={(event) => setPhone(event.target.value)}
        required={smsEnabled}
        error={phoneError}
        helperText={phoneError ? 'Enter a 10-digit mobile number to receive SMS notifications' : undefined}
        size="small"
        sx={{ mb: 3, width: 280, maxWidth: '100%' }}
      />
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell rowSpan={2} sx={{ fontWeight: 600, verticalAlign: 'bottom' }}>
              Notification type
            </TableCell>
            <TableCell colSpan={CHANNELS.length} align="center" sx={{ fontWeight: 600, borderBottom: 'none', pb: 0 }}>
              Notify me by
            </TableCell>
          </TableRow>
          <TableRow>
            {CHANNELS.map((channel) => (
              <TableCell key={channel} align="center" sx={{ width: 90, fontWeight: 600 }}>
                {NOTIFICATION_CHANNEL_LABELS[channel]}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {TYPES.map((type) => (
            <TableRow key={type}>
              <TableCell>{NOTIFICATION_LABELS[type]}</TableCell>
              {CHANNELS.map((channel) => (
                <TableCell key={channel} align="center">
                  <Checkbox
                    checked={draft[type][channel]}
                    onChange={() => toggle(type, channel)}
                    inputProps={{
                      'aria-label': `${NOTIFICATION_LABELS[type]} by ${NOTIFICATION_CHANNEL_LABELS[channel]}`,
                    }}
                  />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Stack direction="row" spacing={2} sx={{ mt: 3 }}>
        <Button variant="contained" disabled={!isDirty || phoneError} onClick={save}>
          Save Changes
        </Button>
        <Button disabled={!isDirty} onClick={cancel}>
          Cancel
        </Button>
      </Stack>
    </Paper>
  );
};
